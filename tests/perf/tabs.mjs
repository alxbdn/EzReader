import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { builtApp, checkThresholds, cliOptions, cpuPercent, here, openApp, percentile, readJson, seededRandom, serveApp, summarize, treeUsage } from "./harness.mjs";

const { opt } = cliOptions();
const profileName = opt("--profile", "quick");
const outPath = opt("--out", "perf-tabs-results.json");
const workDir = resolve(opt("--dir", join(tmpdir(), "ezreader-perf-tabs")));
const profile = readJson("tabs-profiles.json")[profileName];
if (!profile) throw new Error(`Unknown profile ${profileName}`);
const rounds = Number(opt("--rounds", profile.rounds));
const splitRounds = Number(opt("--split-rounds", profile.splitRounds ?? 1));
const thresholds = readJson("tabs-thresholds.json");
const dist = builtApp();

mkdirSync(workDir, { recursive: true });
const docs = profile.docs.map((d, i) => {
  const path = join(workDir, `doc${i + 1}-${d.pages}p.pdf`);
  if (!existsSync(path)) execFileSync(process.execPath, [join(here, "make-big-pdf.mjs"), path, String(d.pages), String(d.scanEvery ?? 5)], { stdio: "inherit" });
  return { ...d, path, name: path.split("/").pop(), expected: d.pages * d.annotationsPerPage };
});
const byPath = new Map(docs.map((d) => [d.path, d]));

const server = await serveApp(dist, (url) => {
  if (!url.pathname.startsWith("/file/")) return null;
  const asked = decodeURIComponent(url.pathname.slice(6));
  return byPath.has(asked) ? asked : false;
});
const { origin } = server;

const tauriStub = ({ origin, specs }) => {
  let next = 1;
  const callbacks = new Map();
  const listeners = new Map();
  const SIG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
  const colors = [{ r: 229, g: 57, b: 53 }, { r: 30, g: 30, b: 200 }, { r: 255, g: 235, b: 59 }, { r: 20, g: 140, b: 60 }];
  const make = (spec) => {
    const out = [];
    let seed = spec.pages * 7919 + spec.annotationsPerPage;
    const rnd = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
    const kinds = spec.inkHeavy ? ["ink", "ink", "ink", "highlight", "text", "rect"] : ["highlight", "ink", "text", "rect", "note", "stamp", "circle", "signature"];
    for (let page = 1; page <= spec.pages; page++) {
      for (let i = 0; i < spec.annotationsPerPage; i++) {
        const kind = kinds[(page + i) % kinds.length];
        const x = 40 + rnd() * 420, y = 60 + rnd() * 700, width = 40 + rnd() * 100, height = 14 + rnd() * 60;
        const color = colors[(page + i) % colors.length];
        const base = { page, x, y, width, height };
        if (kind === "highlight") out.push({ ...base, kind, height: 12, rects: [{ x, y, width, height: 12 }], color, opacity: 0.4 });
        else if (kind === "ink") {
          const n = 50 + Math.floor(rnd() * 150);
          out.push({ ...base, kind, color, strokeWidth: 2, points: Array.from({ length: n }, (_, k) => [k / (n - 1), 0.5 + 0.45 * Math.sin(k / 6 + page)]) });
        } else if (kind === "text") out.push({ page, x, y, kind, width: 180, content: `Note ${page}.${i} lorem ipsum dolor`, color, fontSize: 11, bold: false, italic: false, underline: false, alignment: "left" });
        else if (kind === "rect" || kind === "circle") out.push({ ...base, kind, color, strokeWidth: 2 });
        else if (kind === "note") out.push({ ...base, kind, width: 20, height: 20, content: `Comment ${page}.${i}`, color });
        else if (kind === "stamp") out.push({ ...base, kind, width: 24, height: 24, mark: i % 2 ? "cross" : "check", color });
        else out.push({ ...base, kind, imageData: SIG });
      }
    }
    return out;
  };
  window.__perfSaved = {};
  window.__perfAlias = {};
  window.__perfUnknown = new Set();
  window.__perfOcr = 0;
  window.__perfEmit = (event, payload) => {
    for (const id of listeners.get(event) ?? []) callbacks.get(id)?.({ event, id, payload });
  };
  const ocrResult = {
    text: "", language: "en",
    lines: Array.from({ length: 40 }, (_, l) => ({
      text: "", words: Array.from({ length: 10 }, (_, w) => ({ text: `word${w}`, x: 0.08 + w * 0.085, y: 0.06 + l * 0.022, w: 0.07, h: 0.012 })),
    })),
  };
  const answers = {
    inspect_pdf_signatures: [],
    get_startup_args: { filePath: null, shouldPrint: false },
    read_annotations: [],
    temp_tag: "perf",
    "plugin:path|resolve_directory": "/tmp",
    "plugin:window|inner_size": { width: 1280, height: 800 },
    "plugin:window|outer_size": { width: 1280, height: 800 },
    "plugin:window|scale_factor": window.devicePixelRatio,
    "plugin:window|is_maximized": false,
    "plugin:window|is_fullscreen": false,
  };
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: "main" }, currentWebview: { windowLabel: "main", label: "main" } },
    plugins: { path: { sep: "/", delimiter: ":" } },
    convertFileSrc: (p) => `${origin}/file/${encodeURIComponent(window.__perfAlias[p] ?? p)}`,
    transformCallback: (cb) => { const id = next++; callbacks.set(id, cb); return id; },
    unregisterCallback: (id) => callbacks.delete(id),
    invoke: async (cmd, a = {}) => {
      if (cmd === "ocr_image") { window.__perfOcr++; await new Promise((r) => setTimeout(r, 250)); return ocrResult; }
      if (cmd === "open_for_display") return { annotations: specs[a.filePath] ? make(specs[a.filePath]) : [], workingCopy: false };
      if (cmd === "save_annotated_pdf") {
        window.__perfSaved[a.inputPath] = a.annotations.length;
        if (a.outputPath) window.__perfAlias[a.outputPath] = window.__perfAlias[a.inputPath] ?? a.inputPath;
        return null;
      }
      if (cmd === "plugin:path|basename") return String(a.path ?? "").split("/").pop();
      if (cmd === "plugin:event|listen") {
        if (!listeners.has(a.event)) listeners.set(a.event, []);
        listeners.get(a.event).push(a.handler);
        return a.handler;
      }
      if (cmd in answers) return answers[cmd];
      window.__perfUnknown.add(cmd);
      return null;
    },
  };
};

const QUIET_BEFORE_IDLE_MS = 12000;

const specs = Object.fromEntries(docs.filter((d) => d.annotationsPerPage > 0).map((d) => [d.path, { pages: d.pages, annotationsPerPage: d.annotationsPerPage, inkHeavy: !!d.inkHeavy }]));
const app = await openApp(tauriStub, { origin, specs });
const { page, errors, samples, sample, gc, settle, pageReady, goTo, pdfWorkerHeapMb } = app;

const shown = () => page.evaluate(() => ({
  tab: document.querySelector(".side-tab.active .side-tab-name")?.textContent ?? "",
  pages: document.querySelectorAll("#viewer-scroll .page-wrapper").length,
  tabs: document.querySelectorAll(".side-tab[data-tab]").length,
  dirty: [...document.querySelectorAll(".side-tab.dirty .side-tab-name")].map((e) => e.textContent),
}));

const visiblePage = () => page.evaluate(() => {
  const root = document.getElementById("viewer-scroll").getBoundingClientRect();
  for (const w of document.querySelectorAll("#viewer-scroll .page-wrapper")) {
    const r = w.getBoundingClientRect();
    if (r.bottom > root.top + 40 && r.top < root.bottom) return Number(w.dataset.page);
  }
  return 1;
});
const waitForDoc = (doc, timeout = 60000) => page.waitForFunction(([name, pages]) => {
  const tab = document.querySelector(".side-tab.active .side-tab-name")?.textContent;
  if (tab !== name || document.querySelectorAll("#viewer-scroll .page-wrapper").length !== pages) return false;
  return [...document.querySelectorAll("#viewer-scroll .page-wrapper .page-canvas")].some((c) => c.width > 0);
}, [doc.name, doc.pages], { timeout, polling: 16 });
const shownReady = async (doc, timeout = 30000) => {
  const t0 = performance.now();
  await waitForDoc(doc, timeout);
  await pageReady(await visiblePage(), timeout);
  return performance.now() - t0;
};

await page.goto(origin);
await page.waitForFunction(() => window.__TAURI_INTERNALS__ && !document.getElementById("app").classList.contains("booting"), null, { timeout: 30000 });
await page.waitForTimeout(500);
await gc();
const empty = await sample("empty");

console.log(`Opening ${docs.length} documents in tabs`);
const tOpen = performance.now();
await page.evaluate((paths) => window.__perfEmit("open-files", paths), docs.map((d) => d.path));
await page.waitForFunction((n) => document.querySelectorAll(".side-tab[data-tab]").length === n, docs.length, { timeout: 120000, polling: 50 });
const openFailed = await shownReady(docs[docs.length - 1], 120000).then(() => false, () => true);
const openAllMs = performance.now() - tOpen;
const mismatches = [];
if (openFailed) mismatches.push(`the last tab opened (${docs[docs.length - 1].name}) was not drawn within 2 minutes`);
await settle();
await gc();
const opened = await sample("all opened");
console.log(`  ${docs.length} tabs open in ${openAllMs.toFixed(0)} ms`);

const scroller = page.locator("#viewer-scroll");
const mainCentre = async () => {
  const b = await scroller.boundingBox();
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};
let centre = await mainCentre();
await page.mouse.move(centre.x, centre.y);

const rnd = seededRandom();

const switchMs = [];
const jumpMs = [];
const added = new Map(docs.map((d) => [d.path, 0]));

async function drawRect() {
  const annotate = page.locator('.mode-btn[data-mode="annotate"]');
  let changed = false;
  if ((await page.evaluate(() => document.body.dataset.mode)) !== "annotate") {
    await annotate.first().click();
    changed = true;
  }
  const shapes = page.locator('.tool-btn[data-group="shapes"]');
  if (!(await shapes.first().isVisible())) return false;
  if ((await shapes.first().getAttribute("aria-pressed")) !== "true") {
    await shapes.first().click();
    changed = true;
  }
  if (changed) await settle();
  await pageReady(await visiblePage(), 30000);
  const rect = await page.evaluate(() => {
    const root = document.getElementById("viewer-scroll").getBoundingClientRect();
    const minTop = root.top + 48;
    let best = null;
    let bestArea = 0;
    for (const canvas of document.querySelectorAll("#viewer-scroll .page-wrapper .page-annotation-canvas")) {
      if (canvas.width <= 0 || canvas.height <= 0) continue;
      const r = canvas.getBoundingClientRect();
      const left = Math.max(r.left, root.left);
      const right = Math.min(r.right, root.right);
      const top = Math.max(r.top, minTop);
      const bottom = Math.min(r.bottom, root.bottom);
      const width = right - left;
      const height = bottom - top;
      if (width >= 60 && height >= 60 && width * height > bestArea) {
        bestArea = width * height;
        best = { left, top, width, height };
      }
    }
    return best;
  });
  if (!rect) return false;
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  const dx = Math.min(80, Math.max(20, rect.width / 4));
  const dy = Math.min(50, Math.max(20, rect.height / 4));
  await page.mouse.move(cx - dx, cy - dy);
  await page.mouse.down();
  await page.mouse.move(cx, cy, { steps: 4 });
  await page.mouse.move(cx + dx, cy + dy, { steps: 4 });
  await page.mouse.up();
  await page.keyboard.press("Escape");
  centre = await mainCentre();
  await page.mouse.move(centre.x, centre.y);
  return true;
}

async function visit(doc, r) {
  const t0 = performance.now();
  await page.keyboard.press("Control+Tab");
  await waitForDoc(doc, 30000).catch(() => {});
  await settle(300, 30000);
  const vp = await visiblePage();
  await pageReady(vp, 30000);
  switchMs.push(performance.now() - t0 - 300);
  console.log(`  ${doc.name}: shown in ${switchMs[switchMs.length - 1].toFixed(0)} ms`);
  const now = await shown();
  if (now.tab !== doc.name) mismatches.push(`round ${r}: expected tab ${doc.name}, got ${now.tab}`);
  if (now.pages !== doc.pages) mismatches.push(`round ${r}: ${doc.name} shows ${now.pages} pages instead of ${doc.pages}`);
  for (let i = 0; i < 8; i++) {
    const target = 1 + Math.floor(rnd() * doc.pages);
    await goTo(target);
    jumpMs.push(await pageReady(target));
  }
  for (let i = 0; i < 40; i++) {
    await page.mouse.wheel(0, 500);
    await page.waitForTimeout(16);
  }
  await settle();
  if (await drawRect()) added.set(doc.path, added.get(doc.path) + 1);
  await settle();
}

const order = (start) => docs.map((_, i) => docs[(start + i + 1) % docs.length]);
const busyStart = treeUsage();
let afterFirst = opened;
const ranRounds = openFailed ? 0 : rounds;
for (let r = 1; r <= ranRounds; r++) {
  for (const doc of order(docs.length - 1)) await visit(doc, r);
  await gc();
  const m = await sample(`after round ${r}`);
  if (r === 1) afterFirst = m;
}

const splitOpenMs = [];
const splitSwapMs = [];
const companionReady = (name, timeout = 30000) => page.waitForFunction((want) => {
  const pane = document.querySelector(".companion-scroll");
  if (!pane || pane.hidden) return false;
  if (document.querySelector(".pane-pill-companion .pane-pill-name")?.textContent !== want) return false;
  return [...pane.querySelectorAll(".page-canvas")].some((c) => c.width > 0);
}, name, { timeout, polling: 16 });
const splitState = () => page.evaluate(() => ({
  active: document.querySelector(".side-tab.active .side-tab-name")?.textContent ?? "",
  companionHidden: document.querySelector(".companion-scroll")?.hidden ?? null,
  companion: document.querySelector(".pane-pill-companion .pane-pill-name")?.textContent ?? "",
  companionPages: document.querySelectorAll(".companion-scroll .page-wrapper").length,
  companionDrawn: [...document.querySelectorAll(".companion-scroll .page-canvas")].filter((c) => c.width > 0).length,
}));
const splitClosed = () => page.waitForFunction(() => document.querySelector(".companion-scroll")?.hidden !== false, null, { timeout: 10000 })
  .then(() => true, () => false);

async function sideBySide(doc, partner, r) {
  let t0 = performance.now();
  await page.keyboard.press("Control+Shift+Backslash");
  const opened = await companionReady(partner.name).then(() => true, () => false);
  splitOpenMs.push(performance.now() - t0);
  console.log(`  ${doc.name} | ${partner.name}: side by side in ${splitOpenMs[splitOpenMs.length - 1].toFixed(0)} ms`);
  if (!opened) { mismatches.push(`side by side round ${r}: ${partner.name} did not show next to ${doc.name} (${JSON.stringify(await splitState())})`); return; }
  if (await drawRect()) added.set(doc.path, added.get(doc.path) + 1);
  await settle();
  const pane = await page.locator(".companion-scroll").boundingBox();
  t0 = performance.now();
  await page.mouse.click(pane.x + pane.width / 2, pane.y + pane.height / 2);
  const swapped = await waitForDoc(partner, 30000).then(() => companionReady(doc.name)).then(() => true, () => false);
  splitSwapMs.push(performance.now() - t0);
  if (!swapped) mismatches.push(`side by side round ${r}: a click on ${partner.name} did not swap it with ${doc.name} (${JSON.stringify(await splitState())})`);
  else if (await drawRect()) added.set(partner.path, added.get(partner.path) + 1);
  await settle();
  await page.keyboard.press("Control+Shift+Backslash");
  if (!(await splitClosed())) mismatches.push(`side by side round ${r}: the shortcut did not close the view`);
  await settle();
}

const showTab = async (doc) => {
  await page.locator(".side-tab[data-tab]", { hasText: doc.name }).first().click();
  await waitForDoc(doc, 30000).catch(() => {});
  await settle();
};

const ranSplitRounds = openFailed || docs.length < 2 ? 0 : splitRounds;
for (let r = 1; r <= ranSplitRounds; r++) {
  for (const [at, doc] of docs.entries()) {
    const partner = docs[(at + docs.length - 1) % docs.length];
    await showTab(partner);
    await showTab(doc);
    await sideBySide(doc, partner, r);
  }
  await gc();
  await sample(`after side by side round ${r}`);
}
const busyEnd = treeUsage();

const before = await shown();
const lostDirty = docs.filter((d) => added.get(d.path) > 0 && !before.dirty.includes(d.name)).map((d) => d.name);

await page.evaluate(() => { window.__perfSaved = {}; });
for (const doc of openFailed ? [] : order(docs.length - 1)) {
  await showTab(doc);
  await page.keyboard.press("Control+s");
  await page.waitForFunction((p) => p in window.__perfSaved, doc.path, { timeout: 30000 }).catch(() => {});
}
const saved = await page.evaluate(() => window.__perfSaved);
let lost = 0;
const perDoc = docs.map((d) => {
  const want = d.expected + added.get(d.path);
  const got = saved[d.path] ?? 0;
  if (!openFailed) lost += Math.max(0, want - got);
  return { name: d.name, pages: d.pages, annotations_expected: want, annotations_saved: got, drawn: added.get(d.path) };
});
const drawn = [...added.values()].reduce((a, b) => a + b, 0);

await gc();
const end = await sample("end");
const workerHeapMb = await pdfWorkerHeapMb();
await page.waitForTimeout(QUIET_BEFORE_IDLE_MS);
const idleA = treeUsage();
await page.waitForTimeout(5000);
const idleB = treeUsage();
const unknown = await page.evaluate(() => [...window.__perfUnknown]);
await app.close();
server.close();

const totalPages = docs.reduce((a, d) => a + d.pages, 0);
const totalAnnotations = docs.reduce((a, d) => a + d.expected, 0);
const results = {
  tabs: docs.length,
  pages: totalPages,
  annotations: totalAnnotations,
  rounds: ranRounds,
  open_all_ms: openAllMs,
  switch_p95_ms: percentile(switchMs, 95),
  switch_median_ms: percentile(switchMs, 50),
  jump_p95_ms: percentile(jumpMs, 95),
  split_rounds: ranSplitRounds,
  split_open_p95_ms: splitOpenMs.length ? percentile(splitOpenMs, 95) : 0,
  split_swap_p95_ms: splitSwapMs.length ? percentile(splitSwapMs, 95) : 0,
  memory_empty_mb: empty.mb,
  memory_opened_mb: opened.mb,
  memory_peak_mb: Math.max(...samples.map((s) => s.mb)),
  memory_end_mb: end.mb,
  memory_leak_per_round_mb: ranRounds > 1 ? (end.mb - afterFirst.mb) / (ranRounds - 1) : 0,
  heap_opened_mb: opened.heapMb,
  heap_end_mb: end.heapMb,
  heap_leak_per_round_mb: ranRounds > 1 ? (end.heapMb - afterFirst.heapMb) / (ranRounds - 1) : 0,
  dom_nodes_end: end.nodes,
  dom_nodes_growth_after_round_1: end.nodes - afterFirst.nodes,
  pdf_worker_heap_end_mb: workerHeapMb,
  canvas_peak_mb: Math.max(...samples.map((s) => s.canvasMb)),
  cpu_busy_percent: cpuPercent(busyStart, busyEnd),
  cpu_idle_percent: cpuPercent(idleA, idleB),
  annotations_drawn: drawn,
  annotations_lost: lost,
  dirty_tabs_lost: lostDirty.length,
  wrong_document_shown: mismatches.length,
  page_errors: errors.length,
  test_seconds: (busyEnd.at - busyStart.at) / 1000,
};
if (drawn === 0 && !openFailed) mismatches.push("no annotation could be drawn");
results.wrong_document_shown = mismatches.length;

const { rows, failed } = checkThresholds(results, thresholds, 30);
console.log("\nDocuments");
for (const d of perDoc) console.log(`  ${d.name.padEnd(22)} ${String(d.annotations_saved).padStart(6)} / ${d.annotations_expected} annotations saved`);
if (mismatches.length) console.log("\nProblems:\n  " + mismatches.join("\n  "));
if (lostDirty.length) console.log(`\nTabs no longer marked as changed: ${lostDirty.join(", ")}`);
if (errors.length) console.log("\nPage errors:\n  " + errors.join("\n  "));
if (unknown.length) console.log(`\nCommands answered with null: ${unknown.join(", ")}`);

writeFileSync(outPath, JSON.stringify({ profile: profileName, results, thresholds, documents: perDoc, samples, switchMs, jumpMs, splitOpenMs, splitSwapMs, mismatches, errors, date: new Date().toISOString() }, null, 2));
let documentsMd = `\n| Document | Pages | Annotations saved |\n|---|---:|---:|\n`;
for (const d of perDoc) documentsMd += `| ${d.name} | ${d.pages} | ${d.annotations_saved} / ${d.annotations_expected} |\n`;
summarize(`Tabs test (${profileName}): ${docs.length} tabs, ${totalPages} pages, ${totalAnnotations} annotations`, rows, documentsMd);
process.exit(failed ? 1 : 0);
