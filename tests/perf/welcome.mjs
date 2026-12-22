import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { chromium } from "playwright";
import { builtApp, cliOptions, here, serveApp } from "./harness.mjs";

const { opt } = cliOptions();
const dist = opt("--dist") ? resolve(opt("--dist")) : builtApp();
const only = opt("--only");
const css = opt("--css");
const MOVE_MS = 2500;
const REST_MS = 3500;
const TAIL_LIMIT_MS = 5000;

const HD = { viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 };
const UHD = { viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 2 };
const SCENARIOS = [
  { name: "1080p, no GPU, CPU 1x", screen: HD, gpu: false, cpu: 1 },
  { name: "1080p, no GPU, CPU 4x", screen: HD, gpu: false, cpu: 4 },
  { name: "1080p, no GPU, CPU 6x", screen: HD, gpu: false, cpu: 6 },
  { name: "4K, no GPU, CPU 4x", screen: UHD, gpu: false, cpu: 4 },
  { name: "4K, no GPU, CPU 6x", screen: UHD, gpu: false, cpu: 6 },
  { name: "4K, GPU, CPU 4x", screen: UHD, gpu: true, cpu: 4 },
].filter((s) => !only || s.name.includes(only));

function instrument() {
  const native = window.requestAnimationFrame.bind(window);
  const bench = { calls: [], frames: [], repaints: 0, watching: false };
  let painted = false;
  const clear = CanvasRenderingContext2D.prototype.clearRect;
  CanvasRenderingContext2D.prototype.clearRect = function (...rect) {
    painted = true;
    return clear.apply(this, rect);
  };
  window.__BENCH__ = bench;
  window.requestAnimationFrame = (cb) => native((now) => {
    painted = false;
    const from = performance.now();
    cb(now);
    bench.calls.push([from, performance.now() - from]);
    if (painted) bench.repaints++;
  });
  bench.watch = () => {
    bench.watching = true;
    const next = (now) => {
      if (!bench.watching) return;
      bench.frames.push(now);
      native(next);
    };
    native(next);
  };
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const at = (list, q) => list.length ? [...list].sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(list.length * q))] : 0;
const round = (n) => Math.round(n * 10) / 10;

async function measure({ name, screen, gpu, cpu }, origin) {
  const browser = await chromium.launch({
    channel: "chromium",
    args: gpu ? ["--enable-gpu", "--ignore-gpu-blocklist"] : ["--disable-gpu", "--disable-software-rasterizer"],
  });
  const system = await browser.newBrowserCDPSession();
  const cpuTime = async () => (await system.send("SystemInfo.getProcessInfo")).processInfo.reduce((sum, p) => sum + p.cpuTime, 0) * 1000;
  const page = await browser.newPage({ ...screen, reducedMotion: "no-preference" });
  await page.addInitScript("window.__EZ_STUB__ = {};");
  await page.addInitScript(readFileSync(join(here, "..", "visual", "tauri-stub.js"), "utf8"));
  await page.addInitScript(instrument);
  await page.goto(origin);
  await page.locator(".welcome-dots").waitFor({ state: "attached" });
  if (css) await page.addStyleTag({ content: css });
  await wait(1200);
  const paint = await page.evaluate(() => performance.getEntriesByName("first-contentful-paint")[0]?.startTime ?? 0);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Performance.enable");
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: cpu });
  const busy = async () => (await cdp.send("Performance.getMetrics")).metrics.find((m) => m.name === "TaskDuration").value * 1000;
  const mouse = (type, x, y, extra = {}) => cdp.send("Input.dispatchMouseEvent", { type, x, y, ...extra });

  const cpuStart = await cpuTime(), busyStart = await busy();
  await page.evaluate(() => window.__BENCH__.watch());
  const start = performance.now();
  const sent = [];
  let clicks = 0;
  for (let t = 0; t < MOVE_MS; t = performance.now() - start) {
    const a = (t / 1000) * 2.2;
    const x = 960 + Math.cos(a) * 700, y = 560 + Math.sin(a * 1.7) * 330;
    sent.push(mouse("mouseMoved", x, y));
    if (t > (clicks + 1) * 800 && clicks < 2) {
      clicks++;
      sent.push(mouse("mousePressed", 150, 500, { button: "left", clickCount: 1 }), mouse("mouseReleased", 150, 500, { button: "left", clickCount: 1 }));
    }
    await wait(8);
  }
  await Promise.all(sent);
  const active = await page.evaluate(() => {
    const b = window.__BENCH__;
    b.watching = false;
    return { frames: b.frames, repaints: b.repaints, script: b.calls.map((c) => c[1]) };
  });
  const elapsed = performance.now() - start;
  const cpuActive = await cpuTime() - cpuStart, busyActive = await busy() - busyStart;

  await wait(REST_MS);
  const resting = await page.evaluate(async () => {
    const before = window.__BENCH__.calls.length;
    await new Promise((r) => setTimeout(r, 500));
    return (window.__BENCH__.calls.length - before) * 2;
  });

  await mouse("mouseMoved", 900, 5);
  const left = await page.evaluate(() => performance.now());
  let tail = 0;
  for (;;) {
    await wait(400);
    const [now, lastCall] = await page.evaluate(() => [performance.now(), window.__BENCH__.calls.at(-1)?.[0] ?? 0]);
    tail = Math.max(0, lastCall - left);
    if (now - lastCall > 700 || now - left > TAIL_LIMIT_MS) break;
  }
  await browser.close();
  const gaps = active.frames.slice(1).map((t, i) => t - active.frames[i]);
  return {
    scenario: name,
    "frame p50 ms": round(at(gaps, 0.5)),
    "frame p95 ms": round(at(gaps, 0.95)),
    "repaints/s": Math.round((active.repaints / elapsed) * 1000),
    "script p50 ms": round(at(active.script, 0.5)),
    "script p95 ms": round(at(active.script, 0.95)),
    "main thread %": round((busyActive / elapsed) * 100),
    "all CPU %": cpu === 1 ? round((cpuActive / elapsed) * 100) : "-",
    "callbacks/s, pointer at rest": resting,
    "s to stop after leave": tail > TAIL_LIMIT_MS - 700 ? `>${TAIL_LIMIT_MS / 1000}` : round(tail / 1000),
    "FCP ms": Math.round(paint),
  };
}

const app = await serveApp(dist, () => null);
const rows = [];
for (const scenario of SCENARIOS) rows.push(await measure(scenario, app.origin));
app.close();
console.table(rows);
