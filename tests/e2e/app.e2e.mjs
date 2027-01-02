import { after, afterEach, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { closeSync, copyFileSync, existsSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { deflateRawSync } from "node:zlib";
import { Builder, By, Key } from "selenium-webdriver";
import { getDocument, OPS } from "pdfjs-dist/legacy/build/pdf.mjs";

const root = resolve(import.meta.dirname, "..", "..");
const exe = process.platform === "win32" ? "ezreader.exe" : "ezreader";
const APP = process.env.EZREADER_APP || join(root, "src-tauri", "target", "debug", exe);
const CORPUS = join(root, "src-tauri", "tests", "corpus");
const SHOTS = join(root, "tests", "e2e", "results");

let driverProc;
let work;
let driver;
let profiles = 0;
let copies = 0;
let port = 4444;

before(() => {
  work = mkdtempSync(join(tmpdir(), "ezreader-e2e-"));
  mkdirSync(SHOTS, { recursive: true });
});

after(async () => {
  await stopDriver();
  if (work) rmSync(work, { recursive: true, force: true });
});

async function startDriver() {
  const profile = join(work, `profile-${++profiles}`);
  const env = {
    ...process.env,
    LANG: "C.UTF-8",
    LANGUAGE: "en",
    XDG_DATA_HOME: join(profile, "data"),
    XDG_CONFIG_HOME: join(profile, "config"),
    XDG_CACHE_HOME: join(profile, "cache"),
    LOCALAPPDATA: join(profile, "local"),
    EZREADER_RECOVERY_DIR: recoveryDir(),
    EZREADER_FOLDERS_FILE: join(profile, "folders.json"),
    MESA_SHADER_CACHE_DIR: join(work, "shaders"),
  };
  for (const dir of [env.XDG_DATA_HOME, env.XDG_CONFIG_HOME, env.XDG_CACHE_HOME, env.LOCALAPPDATA]) mkdirSync(dir, { recursive: true });
  const log = openSync(join(SHOTS, `driver-${profiles}.log`), "w");
  port += 2;
  driverProc = spawn("tauri-driver", ["--port", String(port), "--native-port", String(port + 1)], { env, stdio: ["ignore", log, log], detached: process.platform !== "win32" });
  closeSync(log);
  await waitForDriver();
}

function recoveryDir() {
  return join(work, `profile-${profiles}`, "recovery");
}

function recoveryFiles() {
  const dir = recoveryDir();
  if (!existsSync(dir)) return [];
  try {
    return readdirSync(dir, { recursive: true }).filter((f) => /\.(json|pdf)$/.test(String(f)));
  } catch (e) {
    if (e.code === "ENOENT" || e.code === "EPERM") return null;
    throw e;
  }
}

async function until(what, fn, timeout = 15000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const result = await fn();
    if (result) return result;
    await sleep(100);
  }
  throw new Error(`timed out waiting for ${what}`);
}

async function crash() {
  const pid = Number((await invoke("temp_tag")).slice(1));
  process.kill(pid, "SIGKILL");
  await driver.quit().catch(() => {});
  driver = undefined;
}

async function answerRecovery(label) {
  await waitFor("the recovery question", () => !!document.querySelector(".confirm-dialog"));
  await driver.executeScript((label) => [...document.querySelectorAll(".confirm-dialog button")].find((b) => b.textContent === label).click(), label);
}

afterEach(async (t) => {
  if (driver && (t.passed === false || process.exitCode)) await recordFailure(join(SHOTS, t.name.replace(/[^\w-]+/g, "_")));
  await driver?.quit().catch(() => {});
  driver = undefined;
  await stopDriver();
});

async function recordFailure(file) {
  const orError = (answer) => answer.catch((e) => ({ error: String(e) }));
  if (process.platform === "win32") {
    try {
      execFileSync("powershell", ["-NoProfile", "-Command", `
        Add-Type -AssemblyName System.Drawing
        Add-Type -Name Screen -Namespace App -MemberDefinition '
          [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
          [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr window, int[] edges);'
        [void][App.Screen]::SetProcessDPIAware()
        $window = (Get-Process ezreader | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1).MainWindowHandle
        $edges = New-Object int[] 4
        if (-not [App.Screen]::GetWindowRect($window, $edges)) { exit 1 }
        $size = New-Object System.Drawing.Size ($edges[2] - $edges[0]), ($edges[3] - $edges[1])
        $picture = New-Object System.Drawing.Bitmap $size.Width, $size.Height
        [System.Drawing.Graphics]::FromImage($picture).CopyFromScreen($edges[0], $edges[1], 0, 0, $size)
        $picture.Save($env:SCREEN_FILE)`], { env: { ...process.env, SCREEN_FILE: `${file}.screen.png` }, stdio: "ignore" });
    } catch {}
    try {
      const lines = execFileSync("powershell", ["-NoProfile", "-Command", "Get-CimInstance Win32_Process | Where-Object { $_.Name -like 'ezreader*' } | ForEach-Object { $_.CommandLine }"], { encoding: "utf8" });
      writeFileSync(`${file}.cmdline.txt`, lines);
    } catch {}
  }
  try {
    writeFileSync(`${file}.png`, await driver.takeScreenshot(), "base64");
  } catch {}
  const state = {
    windows: await orError(driver.getAllWindowHandles()),
    attachedTo: await orError(driver.getWindowHandle()),
    page: await orError(driver.executeScript(() => ({
      url: location.href,
      readyState: document.readyState,
      visibility: document.visibilityState,
      focused: document.hasFocus(),
      ageMs: Math.round(performance.now()),
      files: performance.getEntriesByType("resource").map((r) => ({ name: r.name, startMs: Math.round(r.startTime), tookMs: Math.round(r.duration), status: r.responseStatus })),
      html: document.documentElement.outerHTML.slice(0, 20000),
    }))),
  };
  writeFileSync(`${file}.state.json`, JSON.stringify(state, null, 2));
}

async function stopDriver() {
  if (!driverProc) return;
  try {
    if (process.platform === "win32") execFileSync("taskkill", ["/pid", String(driverProc.pid), "/t", "/f"], { stdio: "ignore" });
    else process.kill(-driverProc.pid, "SIGTERM");
  } catch {}
  driverProc = undefined;
  await until("the driver to release its ports", async () => !(await listening(port)) && !(await listening(port + 1)));
}

function listening(port) {
  return new Promise((done) => {
    const socket = connect({ host: "127.0.0.1", port });
    const answer = (open) => { socket.destroy(); done(open); };
    socket.once("connect", () => answer(true));
    socket.once("error", () => answer(false));
  });
}

async function waitForDriver() {
  for (let i = 0; i < 100; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/status`);
      if (r.ok) return;
    } catch {}
    await sleep(100);
  }
  throw new Error("tauri-driver did not start");
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function launch(...files) {
  if (!driverProc) await startDriver();
  driver = await new Builder()
    .usingServer(`http://127.0.0.1:${port}/`)
    .withCapabilities({ browserName: "wry", "tauri:options": { application: APP, args: files } })
    .build();
  await waitFor("the page to load", () => document.readyState === "complete" && !!document.querySelector(".menubar-item"));
  return driver;
}

function copyOf(name) {
  const path = join(work, `${String(++copies).padStart(3, "0")}-${name}`);
  copyFileSync(join(CORPUS, name), path);
  return path;
}

async function waitFor(what, fn, timeout = 15000, ...args) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    try {
      last = await driver.executeScript(fn, ...args);
      if (last) return last;
    } catch (e) {
      last = e;
    }
    await sleep(100);
  }
  throw new Error(`timed out waiting for ${what} (last: ${last})`);
}

function invoke(cmd, args) {
  return driver.executeAsyncScript(
    (cmd, args, done) => window.__TAURI_INTERNALS__.invoke(cmd, args).then(done, (e) => done({ error: String(e) })),
    cmd, args,
  );
}

function isMoving(el) {
  return driver.executeScript((el) => document.getAnimations().some((a) =>
    a.playState === "running" && a.effect.target?.contains(el) && a.effect.getComputedTiming().endTime !== Infinity), el);
}

async function click(css) {
  const el = await driver.findElement(By.css(css));
  try {
    await driver.wait(async () => (await el.isDisplayed()) && (await el.isEnabled()) && !(await isMoving(el)), 15000);
  } catch (e) {
    throw new Error(`${css} cannot be clicked: ${await whyNotClickable(el)}`, { cause: e });
  }
  await el.click();
}

async function answerCommand(name, answer) {
  await driver.executeScript((name, answer) => {
    const send = window.fetch;
    window.answeredCommands ??= [];
    window.fetch = (url, options) => {
      if (!decodeURIComponent(String(url)).endsWith(`/${name}`)) return send(url, options);
      window.answeredCommands.push(name);
      return Promise.resolve(new Response(JSON.stringify(answer), { headers: { "content-type": "application/json", "Tauri-Response": "ok" } }));
    };
  }, name, answer);
}

function whyNotClickable(el) {
  return driver.executeAsyncScript((el, done) => {
    const opacities = [];
    for (let e = el; e; e = e.parentElement) opacities.push(getComputedStyle(e).opacity);
    const animations = document.getAnimations().map((a) => `${a.animationName ?? a.transitionProperty} ${a.playState} ${a.currentTime}`);
    let frames = 0;
    const count = () => { frames++; requestAnimationFrame(count); };
    requestAnimationFrame(count);
    setTimeout(() => done(JSON.stringify({ disabled: el.disabled, opacities, animations, framesIn500ms: frames, visibility: document.visibilityState })), 500);
  }, el);
}

async function ctrl(key) {
  await driver.actions().keyDown(Key.CONTROL).sendKeys(key).keyUp(Key.CONTROL).perform();
}

async function waitForDocument(pages) {
  await waitFor("the opening screen to close", () => document.getElementById("welcome-screen").classList.contains("hidden"));
  await waitFor(`${pages} pages`, (n) => document.querySelectorAll("#viewer-scroll .page-wrapper").length === n, 15000, pages);
  await waitFor("the first page to be drawn", () => {
    const c = document.querySelector("#viewer-scroll .page-canvas");
    if (!c || !c.width) return false;
    const px = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
    for (let i = 0; i < px.length; i += 4 * 7) if (px[i] < 100) return true;
    return false;
  });
}

async function toast() {
  return waitFor("a message", () => {
    const t = document.getElementById("toast");
    return !t.classList.contains("hidden") && t.textContent;
  });
}

async function drawRectangle() {
  await click("[data-mode=annotate]");
  await click("[data-group=shapes]");
  await waitForStillPage();
  const page = await driver.findElement(By.css("#viewer-scroll .page-wrapper"));
  const { width, height } = await page.getRect();
  const dx = Math.round(width / 5);
  const dy = Math.round(height / 8);
  await driver.actions({ async: true })
    .move({ origin: page, x: -dx, y: -dy }).press()
    .move({ origin: page, x: Math.round(dx / 4), y: Math.round(dy / 2), duration: 250 })
    .release().perform();
}

async function menuEntry(menu, pattern) {
  await click(`[data-menu-id=${menu}]`);
  const found = await driver.executeScript((menu, source) => {
    const entries = [...document.querySelector(`[data-menu-id=${menu}]`).nextElementSibling.querySelectorAll(".menu-entry")];
    const entry = entries.find((e) => new RegExp(source, "i").test(e.textContent) && !e.disabled);
    entry?.click();
    return !!entry || entries.map((e) => e.textContent).join(" | ");
  }, menu, pattern.source);
  assert.equal(found, true, `${pattern} in the ${menu} menu: ${found}`);
}

async function fillPasswords(value) {
  const fields = await until("the password dialog", () => driver.executeScript(() => {
    const shown = [...document.querySelectorAll(".modal-backdrop:not(.hidden) input[type=password]")].filter((input) => input.getClientRects().length > 0);
    return shown.length > 0 && shown;
  }));
  for (const field of fields) {
    await driver.wait(() => field.isDisplayed(), 5000, "a password field stays invisible");
    await field.sendKeys(value);
    assert.equal(await field.getAttribute("value"), value, "the typed password stays in its field");
  }
  await click(".modal-backdrop:not(.hidden) .modal-footer .btn:last-child");
}

async function isLocked(path) {
  const task = getDocument({ data: new Uint8Array(readFileSync(path)), isEvalSupported: false, verbosity: 0 });
  try {
    await task.promise;
    return false;
  } catch (e) {
    if (e.name === "PasswordException") return true;
    throw e;
  } finally {
    await task.destroy();
  }
}

async function waitForStillPage() {
  await waitForStill("#viewer-scroll .page-wrapper");
}

async function waitForStill(css) {
  const still = await driver.executeAsyncScript((css, done) => {
    const start = performance.now();
    let last = "", since = start, frames = 0;
    const look = () => {
      const now = performance.now();
      const el = document.querySelector(css);
      const r = el?.getBoundingClientRect();
      const state = r ? [
        ...[r.x, r.y, r.width, r.height].map(Math.round),
        ...[...el.querySelectorAll("canvas")].map((c) => c.width),
        el.querySelectorAll("*").length,
      ].join(",") : "";
      frames = state && state === last ? frames + 1 : 0;
      if (frames === 0) since = now;
      last = state;
      if (frames >= 30 && now - since >= 500) done(true);
      else if (now - start > 25000) done(false);
      else requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  }, css);
  assert.ok(still, `${css} keeps moving`);
}

function makeCertificate(path, password) {
  const key = join(work, "key.pem");
  const certificate = join(work, "certificate.pem");
  const config = join(work, "openssl.cnf");
  writeFileSync(config, "[req]\nprompt = no\ndistinguished_name = name\n[name]\nCN = EzReader test\n");
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-config", config, "-keyout", key, "-out", certificate], { stdio: "pipe" });
  execFileSync("openssl", ["pkcs12", "-export", "-inkey", key, "-in", certificate, "-out", path, "-passout", `pass:${password}`], { stdio: "pipe" });
  return path;
}

async function picturesOn(path, number) {
  const task = getDocument({ data: new Uint8Array(readFileSync(path)), isEvalSupported: false, verbosity: 0 });
  try {
    const { fnArray } = await (await (await task.promise).getPage(number)).getOperatorList();
    return fnArray.filter((fn) => fn === OPS.paintImageXObject).length;
  } finally {
    await task.destroy();
  }
}

async function strokeColorsOn(path, number) {
  const task = getDocument({ data: new Uint8Array(readFileSync(path)), isEvalSupported: false, verbosity: 0 });
  try {
    const { fnArray, argsArray } = await (await (await task.promise).getPage(number)).getOperatorList();
    return argsArray.filter((_, i) => fnArray[i] === OPS.setStrokeRGBColor).map((args) => args[0]);
  } finally {
    await task.destroy();
  }
}

async function firstPage(path, read) {
  const task = getDocument({ data: new Uint8Array(readFileSync(path)), isEvalSupported: false, verbosity: 0 });
  try {
    return await read(await (await task.promise).getPage(1));
  } finally {
    await task.destroy();
  }
}

function visibleArea(path) {
  return firstPage(path, (page) => page.view);
}

function annotationTexts(path) {
  return firstPage(path, async (page) => (await page.getAnnotations()).map((a) => a.contentsObj?.str));
}

async function pdfInfo(path) {
  const task = getDocument({ data: new Uint8Array(readFileSync(path)), isEvalSupported: false, verbosity: 0 });
  const doc = await task.promise;
  const page = await doc.getPage(1);
  const text = (await page.getTextContent()).items.map((i) => i.str).join(" ");
  const info = { pages: doc.numPages, text, rotate: page.rotate };
  await task.destroy();
  return info;
}

function makePdf(labels, chapters = []) {
  const objects = [];
  const add = (body) => objects.push(body);
  const outlineStart = 4 + labels.length * 2;
  add(`<< /Type /Catalog /Pages 2 0 R${chapters.length ? ` /Outlines ${outlineStart} 0 R` : ""} >>`);
  add(`<< /Type /Pages /Count ${labels.length} /Kids [${labels.map((_, i) => `${4 + i * 2} 0 R`).join(" ")}] >>`);
  add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  labels.forEach((label, i) => {
    const text = `BT /F1 48 Tf 60 740 Td (${label}) Tj ET BT /F1 20 Tf 60 600 Td (Some words to mark on this page) Tj ET`;
    add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`);
    add(`<< /Length ${text.length} >>\nstream\n${text}\nendstream`);
  });
  if (chapters.length) {
    let next = outlineStart + 1;
    const number = (entry) => ({ ...entry, id: next++, children: (entry.children ?? []).map(number) });
    const tree = chapters.map(number);
    const bodies = [];
    const write = (entries, parent) => entries.forEach((entry, i) => {
      const { id, title, page, children } = entry;
      const links = [`/Title (${title})`, `/Parent ${parent} 0 R`, `/Dest [${4 + (page - 1) * 2} 0 R /Fit]`];
      if (i > 0) links.push(`/Prev ${entries[i - 1].id} 0 R`);
      if (i < entries.length - 1) links.push(`/Next ${entries[i + 1].id} 0 R`);
      if (children.length) links.push(`/First ${children[0].id} 0 R /Last ${children.at(-1).id} 0 R /Count -${children.length}`);
      bodies[id] = `<< ${links.join(" ")} >>`;
      write(children, id);
    });
    write(tree, outlineStart);
    add(`<< /Type /Outlines /First ${tree[0].id} 0 R /Last ${tree.at(-1).id} 0 R /Count ${tree.length} >>`);
    for (let id = outlineStart + 1; id < next; id++) add(bodies[id]);
  }
  return writePdf(labels[0].toLowerCase(), objects);
}

function writePdf(name, objects) {
  let file = "%PDF-1.7\n";
  const offsets = objects.map((body, i) => {
    const at = file.length;
    file += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return at;
  });
  const xref = file.length;
  file += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((at) => `${String(at).padStart(10, "0")} 00000 n \n`).join("")}`;
  file += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  const path = join(work, `${String(++copies).padStart(3, "0")}-${name}.pdf`);
  writeFileSync(path, file, "latin1");
  return path;
}

function makeScan() {
  const [width, height] = [150, 210];
  const paper = Buffer.alloc(width * height, 0xdd);
  for (let y = 30; y < 180; y += 16) for (let row = y; row < y + 4; row++) paper.fill(0x22, row * width + 20, row * width + 130);
  const picture = paper.toString("latin1");
  const draw = `q ${width} 0 0 ${height} 0 0 cm /Scan Do Q`;
  return writePdf("scan", [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Resources << /XObject << /Scan 4 0 R >> >> /Contents 5 0 R >>`,
    `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceGray /BitsPerComponent 8 /Length ${picture.length} >>\nstream\n${picture}\nendstream`,
    `<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`,
  ]);
}

async function readPdf(path, read) {
  const task = getDocument({ data: new Uint8Array(readFileSync(path)), isEvalSupported: false, verbosity: 0 });
  try {
    const doc = await task.promise;
    const pages = [];
    for (let i = 1; i <= doc.numPages; i++) pages.push(await read(await doc.getPage(i), doc));
    return pages;
  } finally {
    await task.destroy();
  }
}

function pageLabels(path) {
  return readPdf(path, async (page) => (await page.getTextContent()).items[0]?.str ?? "");
}

function marksOn(path) {
  return readPdf(path, async (page) => (await page.getAnnotations()).map((a) => a.subtype));
}

async function savedAs(what, path, expected, read) {
  await ctrl("s");
  let last;
  try {
    await until(what, async () => {
      last = await read(path);
      return JSON.stringify(last) === JSON.stringify(expected);
    });
  } catch {
    assert.deepEqual(last, expected, what);
  }
}

async function drag(from, to, start = {}, end = {}) {
  const [a, b] = await driver.executeScript((...places) => {
    document.querySelector(places[0]).scrollIntoView({ block: "nearest" });
    return places.map((css) => {
      const r = document.querySelector(css).getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
    });
  }, from, to);
  const x = a.x + (start.x ?? 0), y = a.y + (start.y ?? 0);
  await driver.actions({ async: true })
    .move({ x, y }).press()
    .move({ x: x + 8, y: y + 8, duration: 100 })
    .move({ x: b.x + (end.x ?? 0), y: b.y + (end.y ?? 0), duration: 300 })
    .release().perform();
}

async function onPage(number, x, y) {
  const page = await driver.findElement(By.css(`#viewer-scroll .page-wrapper[data-page='${number}']`));
  const { width, height } = await page.getRect();
  return { origin: page, x: Math.round(width * (x - 0.5)), y: Math.round(height * (y - 0.5)) };
}

async function dragOnPage(from, to, number = 1) {
  await driver.actions({ async: true })
    .move(await onPage(number, ...from)).press()
    .move({ ...await onPage(number, (from[0] + to[0]) / 2, (from[1] + to[1]) / 2), duration: 150 })
    .move({ ...await onPage(number, ...to), duration: 150 })
    .release().perform();
}

async function clickPage(x, y, number = 1) {
  await driver.actions({ async: true }).move(await onPage(number, x, y)).click().perform();
}

async function pickTool(mode, group) {
  await click(`[data-mode=${mode}]`);
  await click(`[data-group=${group}]`);
  await waitForStillPage();
}

async function pickOption(label) {
  const found = await driver.executeScript((label) => {
    const buttons = [...document.querySelectorAll(".opt-panel:not([hidden]) button")].filter((b) => b.getClientRects().length > 0);
    const button = buttons.find((b) => b.textContent.trim() === label);
    button?.click();
    return !!button || buttons.map((b) => b.textContent.trim()).join(" | ");
  }, label);
  assert.equal(found, true, `${label}: ${found}`);
}

async function contextEntry(css, label) {
  await driver.actions().contextClick(await driver.findElement(By.css(css))).perform();
  await waitFor("the context menu", () => !document.querySelector(".ctx-menu").classList.contains("hidden"));
  const found = await driver.executeScript((label) => {
    const entries = [...document.querySelectorAll(".ctx-menu .menu-entry")];
    const entry = entries.find((e) => e.firstChild.textContent === label && !e.disabled);
    entry?.click();
    return !!entry || entries.map((e) => `${e.firstChild.textContent}${e.disabled ? " (off)" : ""}`).join(" | ");
  }, label);
  assert.equal(found, true, `${label}: ${found}`);
}

async function waitForPages(count) {
  await waitFor(`${count} pages`, (n) => document.querySelectorAll("#viewer-scroll .page-wrapper").length === n && document.querySelectorAll(".page-sidebar-thumb").length === n, 15000, count);
}

async function selectPage(number) {
  const thumb = `.page-sidebar-thumb[data-page='${number}']`;
  await driver.executeScript((css) => document.querySelector(css).scrollIntoView({ block: "nearest" }), thumb);
  await click(`${thumb} .page-sidebar-number`);
  await waitFor(`page ${number} to be selected`, (css) => document.querySelector(css).classList.contains("selected"), 5000, thumb);
}

function shownPage() {
  return driver.executeScript(() => {
    const view = document.getElementById("viewer-scroll").getBoundingClientRect();
    return [...document.querySelectorAll("#viewer-scroll .page-wrapper")]
      .findIndex((page) => page.getBoundingClientRect().bottom > view.top + 40) + 1;
  });
}

function tabNames() {
  return driver.executeScript(() => [...document.querySelectorAll(".side-tab[data-tab] .side-tab-name")].map((e) => e.textContent.replace(/^\d+-/, "")));
}

function activeTab() {
  return driver.executeScript(() => document.querySelector(".side-tab.active .side-tab-name")?.textContent.replace(/^\d+-/, ""));
}

function listedAnnotations() {
  return driver.executeScript(() => document.querySelectorAll(".sb-annotations .sb-mark").length);
}

async function otherWindow() {
  const here = await driver.getWindowHandle();
  await until("a second window", async () => (await driver.getAllWindowHandles()).length === 2);
  await driver.switchTo().window((await driver.getAllWindowHandles()).find((h) => h !== here));
  await waitFor("the page to load", () => document.readyState === "complete" && !!document.querySelector(".menubar-item"));
  return here;
}

async function releaseOutside(css, screen) {
  await driver.executeScript((css, screen) => {
    const el = document.querySelector(css);
    const r = el.getBoundingClientRect();
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    const fire = (target, type, clientX, clientY, at = { x: clientX, y: clientY }) =>
      target.dispatchEvent(new PointerEvent(type, { pointerId: 7, button: 0, buttons: 1, clientX, clientY, screenX: at.x, screenY: at.y, bubbles: true }));
    fire(el, "pointerdown", x, y);
    fire(window, "pointermove", x, y + 30);
    fire(window, "pointermove", -40, y + 60, screen);
    fire(window, "pointerup", -40, y + 60, screen);
  }, css, screen);
}

function makeEpub() {
  const para = "Il était une fois, au bord d'une rivière tranquille, un petit voyageur qui rêvait de voir le monde. ".repeat(6);
  const chapter = (title, extra = "") =>
    `<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><link rel="stylesheet" href="s.css"/></head>` +
    `<body><h1>${title}</h1>${`<p>${para}</p>`.repeat(8)}${extra}${`<p>${para}</p>`.repeat(4)}</body></html>`;
  const files = {
    mimetype: "application/epub+zip",
    "META-INF/container.xml": `<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`,
    "OEBPS/content.opf": `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Le Petit Voyageur</dc:title><dc:creator>Jeanne Martin</dc:creator><dc:language>fr</dc:language></metadata>` +
      `<manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="css" href="s.css" media-type="text/css"/>` +
      `<item id="c0" href="c0.xhtml" media-type="application/xhtml+xml"/><item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/><item id="c2" href="c2.xhtml" media-type="application/xhtml+xml"/></manifest>` +
      `<spine><itemref idref="c0"/><itemref idref="c1"/><itemref idref="c2"/></spine></package>`,
    "OEBPS/nav.xhtml": `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol>` +
      `<li><a href="c0.xhtml">Le départ</a><ol><li><a href="c0.xhtml#port">Au port</a></li></ol></li><li><a href="c1.xhtml">La forêt</a></li><li><a href="c2.xhtml">Le retour</a></li></ol></nav></body></html>`,
    "OEBPS/s.css": "h1 { text-align: center } p { text-indent: 1.5em; margin: 0 }",
    "OEBPS/c0.xhtml": chapter("Le départ", `<h2 id="port">Au port</h2>`),
    "OEBPS/c1.xhtml": chapter("La forêt"),
    "OEBPS/c2.xhtml": chapter("Le retour"),
  };
  const locals = [];
  const central = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = Buffer.from(text, "utf8");
    const stored = name === "mimetype";
    const packed = stored ? data : deflateRawSync(data);
    const n = Buffer.from(name, "utf8");
    const local = Buffer.alloc(30 + n.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(stored ? 0 : 8, 8);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(n.length, 26);
    n.copy(local, 30);
    const cd = Buffer.alloc(46 + n.length);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(stored ? 0 : 8, 10);
    cd.writeUInt32LE(packed.length, 20);
    cd.writeUInt32LE(data.length, 24);
    cd.writeUInt16LE(n.length, 28);
    cd.writeUInt32LE(offset, 42);
    n.copy(cd, 46);
    locals.push(local, packed);
    central.push(cd);
    offset += local.length + packed.length;
  }
  const cdSize = central.reduce((s, c) => s + c.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(central.length, 8);
  end.writeUInt16LE(central.length, 10);
  end.writeUInt32LE(cdSize, 12);
  end.writeUInt32LE(offset, 16);
  const path = join(work, `${Date.now()}-book.epub`);
  writeFileSync(path, Buffer.concat([...locals, ...central, end]));
  return path;
}

describe("opening screen", () => {
  test("starts on the opening screen with an Open button and the menus", async () => {
    await launch();
    assert.equal(await waitFor("the opening screen", () => !document.getElementById("welcome-screen").classList.contains("hidden")), true);
    await waitFor("the window to be shown", () => !document.getElementById("app").classList.contains("booting"));
    assert.equal(await driver.findElement(By.css("#welcome-open-btn")).isDisplayed(), true);
    const menus = await driver.executeScript(() => [...document.querySelectorAll(".menubar-item")].map((b) => b.dataset.menuId));
    assert.deepEqual(menus, ["file", "edit", "view", "tools"]);
    const save = await driver.executeScript(() =>
      [...document.querySelectorAll(".menu-entry")].find((e) => e.textContent.includes("Ctrl+S")).disabled);
    assert.equal(save, true);
  });

  test("switching the language to French translates the opening screen and the menus", async () => {
    await launch();
    await driver.executeScript(() => document.querySelector(".lang-btn").click());
    await waitFor("French choice", () => document.querySelector('.lang-menu-item[data-lang="fr"]') !== null);
    await driver.executeScript(() => document.querySelector('.lang-menu-item[data-lang="fr"]').click());
    await waitFor("French menus", () => document.querySelector("[data-menu-id=file]").textContent.trim() === "Fichier");
    await waitFor("a French button", () => /Ouvrir/.test(document.getElementById("welcome-open-btn").textContent));
  });
});

describe("documents", () => {
  test("opens a PDF given on the command line and shows every page", async () => {
    const file = copyOf("pdf14-mixed-sizes-rotated.pdf");
    await launch(file);
    await waitForDocument(4);
    const name = await driver.executeScript(() => document.querySelector(".side-tab.active .side-tab-name")?.textContent);
    assert.match(name, /pdf14-mixed-sizes-rotated\.pdf$/);
    assert.match(await driver.executeScript(() => document.title), /pdf14-mixed-sizes-rotated\.pdf/);
    assert.equal(await invoke("get_page_count", { filePath: file }), 4);
  });

  test("annotates, saves with Ctrl+S, and finds the annotation again after reopening", async () => {
    const file = copyOf("pdf14-mixed-sizes-rotated.pdf");
    const before = readFileSync(file);
    await launch(file);
    await waitForDocument(4);
    await drawRectangle();
    await ctrl("s");
    assert.match(await toast(), /Saved/);

    const after = readFileSync(file);
    assert.notDeepEqual(after, before, "the file on disk changed");
    const info = await pdfInfo(file);
    assert.equal(info.pages, 4);
    assert.match(info.text, /Page 1/);
    const stored = await invoke("read_annotations", { filePath: file });
    assert.equal(stored.length, 1);
    assert.equal(stored[0].kind, "rect");
    assert.equal(stored[0].page, 1);

    await driver.quit();
    await launch(file);
    await waitForDocument(4);
    const again = await invoke("read_annotations", { filePath: file });
    assert.equal(again.length, 1);
  });

  test("opens a PDF at the page where the reader left it", async () => {
    const file = copyOf("pdf14-mixed-sizes-rotated.pdf");
    const shownPage = () => driver.executeScript(() => {
      const view = document.getElementById("viewer-scroll").getBoundingClientRect();
      return [...document.querySelectorAll("#viewer-scroll .page-wrapper")]
        .findIndex((page) => page.getBoundingClientRect().bottom > view.top + 40) + 1;
    });
    await launch(file);
    await waitForDocument(4);
    assert.equal(await shownPage(), 1);
    const opened = await waitFor("the page to be remembered", () => {
      document.querySelectorAll("#viewer-scroll .page-wrapper")[2].scrollIntoView();
      return JSON.parse(localStorage.getItem("ezreader.pdf.places") ?? "[]").find(([, page]) => page === 3)?.[0];
    });
    const [first] = await driver.getAllWindowHandles();
    await invoke("open_file_in_new_window", { path: opened });
    await until("a second window", async () => (await driver.getAllWindowHandles()).length === 2);
    await driver.switchTo().window((await driver.getAllWindowHandles()).find((h) => h !== first));
    await waitForDocument(4);
    await until("page 3", async () => (await shownPage()) === 3);
  });

  test("undo removes the annotation before it is saved", async () => {
    const file = copyOf("pdf14-mixed-sizes-rotated.pdf");
    const before = readFileSync(file);
    await launch(file);
    await waitForDocument(4);
    await drawRectangle();
    await ctrl("z");
    await sleep(300);
    await ctrl("s");
    await sleep(1000);
    const stored = await invoke("read_annotations", { filePath: file });
    assert.equal(stored.length, 0);
    assert.deepEqual(readFileSync(file), before);
  });

  test("opens a form and keeps its fields", async () => {
    const file = copyOf("form-acroform.pdf");
    await launch(file);
    await waitForDocument(1);
    const fields = await waitFor("the form fields", () =>
      document.querySelectorAll("#viewer-scroll input, #viewer-scroll select, #viewer-scroll textarea").length);
    assert.ok(fields >= 4, `${fields} fields shown`);
  });

  test("asks for the password of an encrypted PDF", async () => {
    const file = copyOf("encrypted-aes-256.pdf");
    await launch(file);
    await waitFor("the password prompt", () =>
      [...document.querySelectorAll(".modal-backdrop")].some((m) => !m.classList.contains("hidden") && m.querySelector("input[type=password]")));
    await driver.executeScript(() => {
      const input = [...document.querySelectorAll(".modal-backdrop:not(.hidden) input[type=password]")][0];
      input.focus();
    });
    await driver.switchTo().activeElement().sendKeys("corpus", Key.ENTER);
    await waitForDocument(2);
  });
});

describe("crash recovery", () => {
  test("brings unsaved changes back after a crash, then forgets them once saved", async () => {
    const file = copyOf("pdf14-mixed-sizes-rotated.pdf");
    const before = readFileSync(file);
    await launch(file);
    await waitForDocument(4);
    await drawRectangle();
    await until("the recovery copy", () => recoveryFiles()?.length === 2);
    await crash();
    assert.deepEqual(readFileSync(file), before, "a crash leaves the file alone");

    await launch();
    await answerRecovery("Restore");
    await waitForDocument(4);
    assert.match(await driver.executeScript(() => document.querySelector(".side-tab.active .side-tab-name").textContent), /pdf14-mixed-sizes-rotated\.pdf$/);
    await ctrl("s");
    assert.match(await toast(), /Saved/);
    const stored = await invoke("read_annotations", { filePath: file });
    assert.deepEqual(stored.map((a) => a.kind), ["rect"]);
    await until("the recovery copies to be gone", () => recoveryFiles()?.length === 0);
  });

  test("discards the changes when asked to, and does not ask again", async () => {
    const file = copyOf("pdf14-mixed-sizes-rotated.pdf");
    await launch(file);
    await waitForDocument(4);
    await drawRectangle();
    await until("the recovery copy", () => recoveryFiles()?.length === 2);
    await crash();

    await launch();
    await answerRecovery("Discard");
    await until("the recovery copies to be gone", () => recoveryFiles()?.length === 0);
    await driver.quit();
    await launch();
    await sleep(1000);
    assert.equal(await driver.executeScript(() => document.querySelector(".confirm-dialog")), null);
  });

  test("does not write over a file that another program changed after the crash", async () => {
    const file = copyOf("pdf14-mixed-sizes-rotated.pdf");
    await launch(file);
    await waitForDocument(4);
    await drawRectangle();
    await until("the recovery copy", () => recoveryFiles()?.length === 2);
    await crash();
    copyFileSync(join(CORPUS, "form-acroform.pdf"), file);

    await launch();
    await answerRecovery("Restore");
    await waitForDocument(4);
    const refused = await invoke("save_annotated_pdf", { inputPath: file, outputPath: file, annotations: [], formFields: [] });
    assert.ok(refused?.error, "the changed file is not granted");
  });

  test("keeps no copy of a protected document", async () => {
    const file = copyOf("encrypted-aes-256.pdf");
    await launch(file);
    await waitFor("the password prompt", () => !!document.querySelector(".modal-backdrop:not(.hidden) input[type=password]"));
    await driver.executeScript(() => document.querySelector(".modal-backdrop:not(.hidden) input[type=password]").focus());
    await driver.switchTo().activeElement().sendKeys("corpus", Key.ENTER);
    await waitForDocument(2);
    await sleep(3000);
    assert.deepEqual(recoveryFiles(), []);
  });
});

describe("saving", () => {
  test("a new password protects the file, and removing it opens the file again", async () => {
    const file = copyOf("pdf14-mixed-sizes-rotated.pdf");
    await launch(file);
    await waitForDocument(4);
    await menuEntry("tools", /password/);
    await fillPasswords("Correct-horse-42");
    await ctrl("s");
    await until("the file to be protected", () => isLocked(file));

    await menuEntry("tools", /password/);
    await fillPasswords("Correct-horse-42");
    await ctrl("s");
    await until("the file to open without a password", async () => !(await isLocked(file)));
    assert.equal((await pdfInfo(file)).pages, 4);
  });

  test("a filled form field is written to the file", async () => {
    const file = copyOf("form-acroform.pdf");
    await launch(file);
    await waitForDocument(1);
    await waitFor("the window to appear", () => !document.getElementById("app").classList.contains("booting"));
    await waitFor("the form fields", () => !!document.querySelector(".page-form-layer input[type=text]"));
    await waitForStillPage();
    await click(".page-form-layer input[type=text]");
    const field = await driver.switchTo().activeElement();
    await field.clear();
    await field.sendKeys("Ada Lovelace");
    await waitFor("the typed text", () => document.querySelector(".page-form-layer input[type=text]").value === "Ada Lovelace");
    await ctrl("s");
    assert.match(await toast(), /Saved/);
    const task = getDocument({ data: new Uint8Array(readFileSync(file)), isEvalSupported: false, verbosity: 0 });
    const doc = await task.promise;
    const values = [...(await doc.getFieldObjects()).values()].flat().map((f) => f.value);
    await task.destroy();
    assert.ok(values.includes("Ada Lovelace"), JSON.stringify(values));
  });

  test("a form without fields can be filled and gets real fields", async () => {
    const file = copyOf("flat-form.pdf");
    await launch(file);
    await waitForDocument(3);
    await waitFor("the window to appear", () => !document.getElementById("app").classList.contains("booting"));
    await waitFor("the fields that were found", () => !!document.querySelector(".page-form-layer .flat.comb"));
    await waitForStillPage();
    await click(".page-form-layer .flat[aria-label=surname]");
    await (await driver.switchTo().activeElement()).sendKeys("LOVELACE");
    await click(".page-form-layer .flat[aria-label=Eight]");
    await ctrl("s");
    assert.match(await toast(), /Saved/);
    const task = getDocument({ data: new Uint8Array(readFileSync(file)), isEvalSupported: false, verbosity: 0 });
    const doc = await task.promise;
    const fields = (await (await doc.getPage(1)).getAnnotations()).filter((a) => a.subtype === "Widget");
    await task.destroy();
    const value = (label) => fields.find((f) => f.alternativeText === label)?.fieldValue;
    assert.equal(value("surname"), "LOVELACE");
    assert.equal(value("Eight"), "Yes");
    assert.equal(value("Single scull"), "Off");
    assert.equal(fields.length, 10);
  });

  test("the scan of a form can be filled and gets real fields", async () => {
    const file = copyOf("scanned-form.pdf");
    await launch(file);
    await waitForDocument(1);
    await waitFor("the window to appear", () => !document.getElementById("app").classList.contains("booting"));
    await waitFor("the fields that were found", () => !!document.querySelector(".page-form-layer .flat.comb"), 60000);
    await waitForStillPage();
    await click(".page-form-layer .flat.comb[maxlength='20']");
    await (await driver.switchTo().activeElement()).sendKeys("LOVELACE");
    await ctrl("s");
    assert.match(await toast(), /Saved/);
    const task = getDocument({ data: new Uint8Array(readFileSync(file)), isEvalSupported: false, verbosity: 0 });
    const doc = await task.promise;
    const fields = (await (await doc.getPage(1)).getAnnotations()).filter((a) => a.subtype === "Widget");
    await task.destroy();
    assert.ok(fields.some((f) => f.fieldValue === "LOVELACE" && f.maxLen === 20), JSON.stringify(fields.map((f) => [f.alternativeText, f.fieldValue])));
    assert.ok(fields.filter((f) => f.checkBox).length >= 3);
  });
});

describe("pages", () => {
  test("a page goes out, a blank page goes in, and Save writes both", async () => {
    const file = copyOf("pdf14-mixed-sizes-rotated.pdf");
    await launch(file);
    await waitForDocument(4);
    await waitForStillPage();
    await selectPage(1);
    await click(".sb-delete");
    await waitFor("the page to go", () => document.querySelectorAll("#viewer-scroll .page-wrapper").length === 3);
    await ctrl("s");
    await until("three pages in the file", async () => (await pdfInfo(file)).pages === 3);
    assert.match((await pdfInfo(file)).text, /Page 2/);

    await menuEntry("edit", /blank/);
    await waitFor("the blank page", () => document.querySelectorAll("#viewer-scroll .page-wrapper").length === 4);
    await ctrl("s");
    await until("four pages in the file", async () => (await pdfInfo(file)).pages === 4);
  });

  test("search finds the words of the document", async () => {
    await launch(copyOf("pdf14-mixed-sizes-rotated.pdf"));
    await waitForDocument(4);
    await ctrl("f");
    await waitFor("the search box", () => document.activeElement?.classList.contains("search-pill-input"));
    await driver.switchTo().activeElement().sendKeys("contrat");
    const found = await waitFor("the matches", () => /[1-9]/.test(document.querySelector(".search-pill-status").textContent) && document.querySelector(".search-pill-status").textContent);
    assert.match(found, /\d/);
  });

  test("the outline lists the bookmarks of the file", async () => {
    await launch(copyOf("unicode-links-outlines.pdf"));
    await waitFor("the first page", () => document.querySelectorAll("#viewer-scroll .page-wrapper").length > 0);
    await click(".sb-outline");
    const entries = await waitFor("the bookmarks", () => document.querySelectorAll(".sb-outline-item").length);
    assert.ok(entries > 0);
  });
});

describe("system", () => {
  test("refuses a file that the user never opened or chose", async () => {
    const mine = copyOf("pdf14-mixed-sizes-rotated.pdf");
    const other = copyOf("form-acroform.pdf");
    const before = readFileSync(other);
    await launch(mine);
    await waitForDocument(4);
    assert.equal(await invoke("get_page_count", { filePath: mine }), 4);
    for (const [cmd, args] of [
      ["get_page_count", { filePath: other }],
      ["file_identity", { path: other }],
      ["read_annotations", { filePath: other }],
      ["save_annotated_pdf", { inputPath: mine, outputPath: other, annotations: [], formFields: [] }],
      ["rename_file", { from: other, to: `${other}.moved.pdf` }],
    ]) {
      const answer = await driver.executeAsyncScript(
        (cmd, args, done) => window.__TAURI_INTERNALS__.invoke(cmd, args).then(() => done("allowed"), (e) => done(e?.code ?? String(e))),
        cmd, args,
      );
      assert.equal(answer, "not-allowed", cmd);
    }
    assert.deepEqual(readFileSync(other), before);
  });

  test("a folder shows its files, opens them, and never writes the ones that are not PDFs", async () => {
    const folder = join(work, `folder-${++copies}`);
    const inside = (...names) => join(folder, ...names);
    for (const dir of ["src", "photos", "node_modules"]) mkdirSync(inside(dir), { recursive: true });
    const files = { "README.md": "# My project\n", "src/main.py": "print(1)\n", "photos/beach.jpg": "x", "node_modules/index.js": "x" };
    for (const [name, text] of Object.entries(files)) writeFileSync(inside(...name.split("/")), text);
    copyFileSync(join(CORPUS, "pdf14-mixed-sizes-rotated.pdf"), inside("guide.pdf"));
    const shown = () => driver.executeScript(() => [...document.querySelectorAll(".tree-row")].filter((r) => r.offsetParent).map((r) => r.textContent));
    const open = (name) => driver.executeScript((name) => [...document.querySelectorAll(".tree-row")].find((r) => r.textContent === name).click(), name);
    const pageText = (text) => waitFor(`the text ${text}`, (text) => document.querySelector(".web-page-frame").contentDocument?.body?.textContent.includes(text), 15000, text);

    await launch(folder);
    await pageText("My project");
    assert.deepEqual(await shown(), ["src", "guide.pdf", "README.md"]);
    await open("src");
    await until("the files of src", async () => (await shown()).includes("main.py"));
    await open("main.py");
    await pageText("print(1)");
    for (const [cmd, args] of [
      ["open_folder_file", { path: inside("photos", "beach.jpg") }],
      ["open_folder_file", { path: inside("..", "other.md") }],
      ["list_folder", { path: work }],
      ["rename_file", { from: inside("README.md"), to: inside("moved.md") }],
    ]) {
      const answer = await driver.executeAsyncScript(
        (cmd, args, done) => window.__TAURI_INTERNALS__.invoke(cmd, args).then(() => done("allowed"), (e) => done(e?.code ?? String(e))),
        cmd, args,
      );
      assert.equal(answer, "not-allowed", cmd);
    }
    await open("guide.pdf");
    await waitForDocument(4);
    await click(".ws-square");
    await waitFor("the home page", () => !document.getElementById("welcome-screen").classList.contains("hidden"));
    await click(".ws-open");
    await waitForDocument(4);
    for (const [name, text] of Object.entries(files)) assert.equal(readFileSync(inside(...name.split("/")), "utf8"), text);
  });

  test("commands use the direct channel, and the Internet stays out of reach", async () => {
    await launch();
    const seen = await driver.executeAsyncScript((done) => {
      const blocked = [];
      const sent = [];
      document.addEventListener("securitypolicyviolation", (e) => blocked.push(`${e.effectiveDirective} ${e.blockedURI}`));
      const send = window.fetch;
      window.fetch = (url, options) => { sent.push(decodeURIComponent(String(url))); return send(url, options); };
      window.__TAURI_INTERNALS__.invoke("is_default_pdf_reader")
        .then(() => {
          const blockedCommands = blocked.length;
          const outside = (url) => send(url).then(() => "reached", () => "blocked");
          return Promise.all([outside("https://ezreader.invalid/"), outside("http://ezreader.invalid/")])
            .then((answers) => setTimeout(() => done({ sent, blockedCommands, answers, blocked }), 200));
        })
        .catch((e) => done({ error: String(e) }));
    });
    assert.ok(seen.sent?.some((url) => url.endsWith("is_default_pdf_reader")), JSON.stringify(seen));
    assert.equal(seen.blockedCommands, 0, JSON.stringify(seen));
    assert.deepEqual(seen.answers, ["blocked", "blocked"]);
    assert.equal(seen.blocked.filter((b) => b.startsWith("connect-src")).length, 2, JSON.stringify(seen));
  });

  test("unpacks compressed bytes for a web view that cannot", async () => {
    await launch();
    const text = "Il était une fois. ".repeat(50);
    const answer = await driver.executeAsyncScript((packed, done) => {
      window.__TAURI_INTERNALS__.invoke("inflate_raw", new Uint8Array(packed))
        .then((bytes) => done(new TextDecoder().decode(new Uint8Array(bytes))), (e) => done(`refused: ${JSON.stringify(e)}`));
    }, [...deflateRawSync(Buffer.from(text, "utf8"))]);
    assert.equal(answer, text);
  });

  test("lists the fonts and printers of the computer", async () => {
    await launch();
    const fonts = await invoke("list_system_fonts");
    assert.ok(Array.isArray(fonts));
    if (process.platform === "win32") assert.ok(fonts.includes("Arial"), fonts.join(", "));
    assert.ok(Array.isArray((await invoke("list_printers")).printers));
    assert.equal(typeof (await invoke("is_default_pdf_reader")), "boolean");
    assert.equal(typeof (await invoke("quick_look_state")).available, "boolean");
  });
});

describe("a second file", () => {
  const openedTabs = () => driver.executeScript(() => document.querySelectorAll(".side-tab[data-tab]").length);

  async function launchTwo() {
    await launch(copyOf("pdf14-mixed-sizes-rotated.pdf"), copyOf("form-acroform.pdf"));
    await waitFor("the question", () => document.querySelectorAll(".choice-card").length === 2);
    const question = await driver.executeScript(() => document.querySelector(".choice-box").textContent);
    assert.match(question, /form-acroform\.pdf/);
  }

  test("opens in a tab when the user picks tabs, and Settings shows the choice", async () => {
    await launchTwo();
    await click(".choice-card:first-child");
    await until("the second tab", async () => (await openedTabs()) === 2);
    await ctrl(",");
    const chosen = await driver.executeScript(() => [document.getElementById("settings-opening").value, JSON.parse(localStorage.getItem("pdf-rider-settings")).openingChosen]);
    assert.deepEqual(chosen, ["tabs", true]);
  });

  test("opens in its own window when the user picks windows", async () => {
    await launchTwo();
    await click(".choice-card:last-child");
    await until("the second window", async () => (await driver.getAllWindowHandles()).length === 2);
    assert.equal(await openedTabs(), 1);
  });
});

describe("tools", () => {
  let outputs;
  let outputCount = 0;
  const temporaryFile = (ext) => join(outputs, `${++outputCount}.${ext}`);

  before(() => {
    outputs = mkdtempSync(join(tmpdir(), "ezreader-window-e2e-"));
  });

  after(() => {
    rmSync(outputs, { recursive: true, force: true });
  });

  async function accepted(cmd, args) {
    const result = await driver.executeAsyncScript(
      (cmd, args, done) => window.__TAURI_INTERNALS__.invoke(cmd, args).then((value) => done({ value }), (e) => done({ error: JSON.stringify(e) })),
      cmd, args,
    );
    assert.equal(result.error, undefined, `${cmd}: ${result.error}`);
    return result.value;
  }

  test("a cropped page is smaller in the file", async () => {
    const file = copyOf("pdf14-mixed-sizes-rotated.pdf");
    const [, , width, height] = await visibleArea(file);
    await launch(file);
    await waitForDocument(4);
    await click("[data-mode=edit]");
    await click(".edit-tools [data-adjust=crop]");
    await waitFor("the handles", (css) => !!document.querySelector(css), 10000, ".adj-handle.se");
    await waitForStill(".adj-cropbox");
    const corner = await driver.findElement(By.css(".adj-handle.se"));
    await driver.actions({ async: true })
      .move({ origin: corner }).press()
      .move({ origin: corner, x: -80, y: -80, duration: 250 })
      .release().perform();
    await driver.actions().sendKeys(Key.ENTER).perform();
    await waitFor("the crop view to close", () => document.getElementById("adjust-view").hidden);
    await ctrl("s");
    await until("a smaller page", async () => {
      const [left, bottom, right, top] = await visibleArea(file);
      return right - left < width - 10 && top - bottom < height - 10;
    });
    assert.equal((await pdfInfo(file)).pages, 4);
  });

  test("a text box is written to the file", async () => {
    const file = copyOf("pdf14-mixed-sizes-rotated.pdf");
    await launch(file);
    await waitForDocument(4);
    await click("[data-mode=annotate]");
    await click("[data-group=text]");
    await waitForStillPage();
    const page = await driver.findElement(By.css("#viewer-scroll .page-wrapper"));
    await driver.actions().move({ origin: page, x: -60, y: -40 }).click().perform();
    await waitFor("the text cursor", () => document.activeElement?.isContentEditable || document.activeElement?.tagName === "TEXTAREA");
    await driver.actions().sendKeys("Bon pour accord").perform();
    await ctrl("s");
    await until("the text box in the file", async () => (await annotationTexts(file)).includes("Bon pour accord"));
  });

  test("closing a tab leaves the other document open", async () => {
    await launch(copyOf("pdf14-mixed-sizes-rotated.pdf"), copyOf("form-acroform.pdf"));
    await waitFor("the question", () => document.querySelectorAll(".choice-card").length === 2);
    await click(".choice-card:first-child");
    await waitFor("two tabs", () => document.querySelectorAll(".side-tab[data-tab] .side-tab-close").length === 2);
    await waitForDocument(1);
    await ctrl("w");
    await waitFor("one tab", () => document.querySelectorAll(".side-tab[data-tab]").length === 1);
    await waitForDocument(4);
  });

  test("compression makes a scan smaller and keeps its pages", async () => {
    const file = copyOf("scanned-jpeg.pdf");
    const out = temporaryFile("pdf");
    await launch(file);
    await waitFor("the page", () => document.querySelectorAll("#viewer-scroll .page-wrapper").length > 0);
    const estimate = await accepted("estimate_compression", { inputPath: file });
    assert.equal(estimate.originalBytes, readFileSync(file).length);
    const result = await accepted("compress_pdf", { inputPath: file, outputPath: out, level: "maximum", targetBytes: null });
    assert.equal(result.compressedBytes, readFileSync(out).length);
    assert.ok(result.compressedBytes <= result.originalBytes, JSON.stringify(result));
    assert.equal((await pdfInfo(out)).pages, (await pdfInfo(file)).pages);
  });

  test("extracted pages keep their text and their order", async () => {
    const file = copyOf("pdf14-mixed-sizes-rotated.pdf");
    const out = temporaryFile("pdf");
    await launch(file);
    await waitForDocument(4);
    await accepted("extract_pdf_pages", { inputPath: file, outputPath: out, pages: [2, 3] });
    const info = await pdfInfo(out);
    assert.equal(info.pages, 2);
    assert.match(info.text, /Page 2/);
  });

  test("text goes out as Word, Excel, RTF, web page and plain text", async () => {
    await launch();
    const doc = {
      title: "Facture",
      pages: [{ number: 1, width: 595, height: 842, lines: [{ cells: [{ text: "Total dû", col: 0 }, { text: "42", col: 1 }], size: 12, paraStart: true, heading: 0 }] }],
    };
    for (const [format, starts] of [["docx", "PK"], ["xlsx", "PK"], ["rtf", "{\\rtf"], ["html", "<!"], ["txt", ""]]) {
      const output = temporaryFile(format);
      await accepted("convert_text", { doc, format, output });
      const bytes = readFileSync(output);
      assert.ok(bytes.length > 0 && bytes.toString("utf8").trimStart().startsWith(starts), `${format}: ${bytes.toString("utf8").slice(0, 20)}`);
      if (format === "txt" || format === "html") assert.match(bytes.toString("utf8"), /Total dû/);
    }
  });

  test("a document goes out as an MP3 file with a real voice", { skip: !process.env.EZREADER_VOICES && "this build has no voices" }, async () => {
    const out = temporaryFile("mp3");
    await launch(copyOf("pdf14-mixed-sizes-rotated.pdf"));
    await waitForDocument(4);
    await until("the voices", () => invoke("read_aloud_available"));
    await answerCommand("save_as_dialog", out);
    await menuEntry("file", /^export/i);
    await waitFor("the MP3 choice", () => {
      const card = [...document.querySelectorAll(".ez-card")].find((one) => /MP3/.test(one.textContent) && one.offsetParent);
      card?.click();
      return !!card;
    });
    await driver.executeScript(() => [...document.querySelectorAll(".btn-primary")].find((one) => one.offsetParent && one.textContent.trim() === "Export").click());
    await until("the MP3 file", async () => existsSync(out), 120000);
    const sound = await driver.executeAsyncScript((base64, done) => {
      const bytes = Uint8Array.from(atob(base64), (letter) => letter.charCodeAt(0));
      new OfflineAudioContext(1, 1, 24000).decodeAudioData(bytes.buffer).then((audio) => {
        const samples = audio.getChannelData(0);
        let loudest = 0;
        for (const sample of samples) loudest = Math.max(loudest, Math.abs(sample));
        done({ seconds: audio.duration, loudest });
      }, (error) => done({ error: String(error) }));
    }, readFileSync(out).toString("base64"));
    assert.ok(sound.seconds > 1 && sound.loudest > 0.05, JSON.stringify(sound));
  });

  test("text recognition reads a scan", async () => {
    await launch(copyOf("scanned-jpeg.pdf"));
    await waitFor("the page", () => document.querySelectorAll("#viewer-scroll .page-wrapper").length > 0);
    await menuEntry("tools", /recognize/);
    const text = await waitFor("the recognized text", () => document.querySelector(".ocr-box textarea").value.trim(), 60000);
    assert.match(text, /\w{3,}/);
  });

  test("a scan made searchable keeps its text in the file", async () => {
    const file = copyOf("scanned-jpeg.pdf");
    assert.equal((await pdfInfo(file)).text.trim(), "");
    await launch(file);
    await waitFor("the page", () => document.querySelectorAll("#viewer-scroll .page-wrapper").length > 0);
    await menuEntry("tools", /recognize/);
    await waitFor("the recognized text", () => document.querySelector(".ocr-box textarea").value.trim(), 60000);
    await click(".ocr-bar > .btn:last-child");
    await waitFor("the text layer", () => /added/.test(document.querySelector(".ocr-status").textContent), 60000);
    await driver.actions().sendKeys(Key.ESCAPE).perform();
    await ctrl("s");
    await until("the text in the file", async () => /\w{3,}/.test((await pdfInfo(file)).text));
  });

  test("redaction removes the words from the file", async () => {
    const file = copyOf("pdf14-mixed-sizes-rotated.pdf");
    assert.match((await pdfInfo(file)).text, /Page 1/);
    await launch(file);
    await waitForDocument(4);
    await click("[data-mode=edit]");
    await click("[data-group=redact]");
    await click("[data-redact=area]");
    await waitForStillPage();
    await driver.executeScript(() => { document.getElementById("viewer-scroll").scrollTop = 0; });
    await waitForStillPage();
    const page = await driver.findElement(By.css("#viewer-scroll .page-wrapper"));
    const { width, height } = await page.getRect();
    await driver.actions({ async: true })
      .move({ origin: page, x: Math.round(-width * 0.45), y: Math.round(-height * 0.45) }).press()
      .move({ origin: page, x: Math.round(width * 0.3), y: Math.round(-height * 0.3), duration: 250 })
      .release().perform();
    await answerCommand("plugin:dialog|message", "Yes");
    await ctrl("s");
    await waitFor("the redaction question", () => window.answeredCommands.length === 1);
    await until("the words to leave the file", async () => !/Page 1/.test((await pdfInfo(file)).text));
    assert.equal((await pdfInfo(file)).pages, 4);
  });

  test("a watermark goes on the chosen page only", async () => {
    const file = copyOf("pdf14-mixed-sizes-rotated.pdf");
    const out = temporaryFile("pdf");
    await launch(file);
    await waitForDocument(4);
    const jpegBase64 = await driver.executeScript(() => {
      const canvas = document.createElement("canvas");
      canvas.width = 200;
      canvas.height = 280;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, 200, 280);
      ctx.fillStyle = "#c00";
      ctx.fillRect(40, 120, 120, 40);
      return canvas.toDataURL("image/jpeg").split(",")[1];
    });
    const view = await visibleArea(file);
    await accepted("watermark_pages", { inputPath: file, outputPath: out, pages: [{ page: 1, jpegBase64, widthPx: 200, heightPx: 280, view }] });
    assert.deepEqual([await picturesOn(out, 1), await picturesOn(out, 2)], [1, 0]);
    assert.equal((await pdfInfo(out)).pages, 4);
  });

  test("a signature is intact, and a changed byte is noticed", async () => {
    const file = copyOf("pdf14-mixed-sizes-rotated.pdf");
    const out = temporaryFile("pdf");
    const p12Path = makeCertificate(temporaryFile("p12"), "e2e-password");
    await launch(file);
    await waitForDocument(4);
    await accepted("sign_pdf_with_certificate", { inputPath: file, outputPath: out, request: { p12Path, password: "e2e-password", reason: "Test" } });
    const [signature] = await accepted("inspect_pdf_signatures", { filePath: out });
    assert.deepEqual([signature.status, signature.coversWholeFile, signature.reason], ["intact", true, "Test"], JSON.stringify(signature));
    assert.match(signature.signer, /EzReader test/);

    const bytes = readFileSync(out);
    const at = bytes.indexOf("/MediaBox") + 1;
    bytes[at] = "N".charCodeAt(0);
    writeFileSync(out, bytes);
    assert.equal((await accepted("inspect_pdf_signatures", { filePath: out }))[0].status, "modified");
  });
});

describe("tour: tabs and windows", () => {
  async function openTabs(...others) {
    const first = makePdf(["Alpha", "Beta", "Gamma"]);
    const between = others.map((label) => makePdf([label]));
    const second = makePdf(["Delta", "Epsilon"]);
    await launch(first, ...between, second);
    await waitFor("the question", () => document.querySelectorAll(".choice-card").length === 2);
    await click(".choice-card:first-child");
    await waitFor("every tab", (n) => document.querySelectorAll(".side-tab[data-tab] .side-tab-close").length === n, 15000, 2 + others.length);
    await waitForDocument(2);
    return { first, second };
  }

  test("each tab keeps its own document and its unsaved changes", async () => {
    const { first, second } = await openTabs();
    assert.deepEqual(await tabNames(), ["alpha.pdf", "delta.pdf"]);
    await driver.actions().keyDown(Key.CONTROL).sendKeys(Key.TAB).keyUp(Key.CONTROL).perform();
    await waitForDocument(3);
    assert.equal(await activeTab(), "alpha.pdf");
    await drawRectangle();
    await waitFor("the unsaved mark", () => document.querySelector(".side-tab.active").classList.contains("dirty"));

    await click(".side-tab[data-tab]:last-child");
    await waitForDocument(2);
    assert.equal(await listedAnnotations(), 0);
    await click(".side-tab[data-tab]:first-child");
    await waitForDocument(3);
    await until("the rectangle to be back", async () => (await listedAnnotations()) === 1);
    await savedAs("the rectangle in the first file", first, [["Square"], [], []], marksOn);
    assert.deepEqual(await marksOn(second), [[], []]);
  });

  test("dragging a tab changes the order", async () => {
    await openTabs();
    await drag(".side-tab[data-tab]:first-child", ".side-tab[data-tab]:last-child", {}, { y: 10 });
    await until("the new order", async () => (await tabNames()).join() === "delta.pdf,alpha.pdf");
    assert.equal(await activeTab(), "alpha.pdf");
    await waitForDocument(3);
  });

  test("a tab goes out into its own window with its unsaved changes, and Save writes the real file", async () => {
    const { first } = await openTabs();
    await click(".side-tab[data-tab]:first-child");
    await waitForDocument(3);
    await drawRectangle();
    await until("the rectangle", async () => (await listedAnnotations()) === 1);
    await releaseOutside(".side-tab.active", { x: 6000, y: 4000 });

    const main = await otherWindow();
    await waitForDocument(3);
    assert.deepEqual(await tabNames(), ["alpha.pdf"]);
    assert.deepEqual(await marksOn(first), [[], [], []], "nothing is saved by the move");
    await savedAs("the rectangle in the first file", first, [["Square"], [], []], marksOn);
    await driver.switchTo().window(main);
    await until("one tab left", async () => (await tabNames()).join() === "delta.pdf");
    await waitForDocument(2);
  });

  test("a tab goes into another window that is already open", async () => {
    await openTabs("Zeta");
    await releaseOutside(".side-tab.active", { x: 6000, y: 4000 });
    const main = await otherWindow();
    await waitForDocument(2);
    const other = await driver.getWindowHandle();
    const inside = await waitFor("the new window to come onto the screen", () => {
      const middle = { x: window.screenX + window.outerWidth / 2, y: window.screenY + window.outerHeight / 2 };
      return middle.x < screen.width && middle.y < screen.height && middle;
    });

    await driver.switchTo().window(main);
    await until("two tabs left", async () => (await tabNames()).join() === "alpha.pdf,zeta.pdf");
    await click(".side-tab[data-tab]:last-child");
    await waitForDocument(1);
    await releaseOutside(".side-tab.active", inside);
    await until("one tab left", async () => (await tabNames()).join() === "alpha.pdf");
    assert.equal((await driver.getAllWindowHandles()).length, 2);
    await driver.switchTo().window(other);
    await until("both tabs", async () => (await tabNames()).join() === "delta.pdf,zeta.pdf");
  });

  test("a page dropped on the document opens in a new tab, and the file keeps it", async () => {
    const file = makePdf(["Alpha", "Beta", "Gamma"]);
    await launch(file);
    await waitForDocument(3);
    await waitForStillPage();
    await drag(".page-sidebar-thumb[data-page='2'] .page-sidebar-frame", "#viewer-scroll");
    await until("a second tab", async () => (await tabNames()).length === 2);
    await waitForDocument(1);
    assert.match(await activeTab(), /alpha \(page 2\)/);
    assert.deepEqual(await pageLabels(file), ["Alpha", "Beta", "Gamma"]);
  });

  test("a page dragged out of the window opens in its own window", async () => {
    const file = makePdf(["Alpha", "Beta", "Gamma"]);
    await launch(file);
    await waitForDocument(3);
    await waitForStillPage();
    await releaseOutside(".page-sidebar-thumb[data-page='3'] .page-sidebar-frame", { x: 6000, y: 4000 });
    const main = await otherWindow();
    await waitForDocument(1);
    await waitFor("the words of page 3", () => /Gamma/.test(document.querySelector(".page-text-layer")?.textContent ?? ""));
    await driver.switchTo().window(main);
    await waitForDocument(3);
  });
});

describe("tour: chapters", () => {
  const chapters = [
    { title: "Start", page: 1 },
    { title: "Middle", page: 2, children: [{ title: "Detail", page: 3, children: [{ title: "Deep detail", page: 4 }] }] },
    { title: "End", page: 5 },
  ];
  const labels = ["Alpha", "Beta", "Gamma", "Delta", "Epsilon"];
  const shownChapters = () => driver.executeScript(() => [...document.querySelectorAll(".sb-outline-item")].filter((e) => e.getClientRects().length > 0).map((e) => e.textContent));

  async function clickChapter(title, part = ".sb-outline-item") {
    await driver.executeScript((title, part) => [...document.querySelectorAll(".sb-outline-row")].find((r) => r.textContent.includes(title)).querySelector(part).click(), title, part);
  }

  async function openChapters(file) {
    await launch(file);
    await waitForDocument(5);
    await waitForStillPage();
    await click(".sb-outline");
    await waitFor("the chapters", () => document.querySelectorAll(".sb-outline-item").length === 5);
  }

  test("branches open and close, and a chapter goes to its page", async () => {
    await openChapters(makePdf(labels, chapters));
    assert.deepEqual(await shownChapters(), ["Start", "Middle", "End"]);
    await clickChapter("Middle", ".sb-outline-toggle");
    assert.deepEqual(await shownChapters(), ["Start", "Middle", "Detail", "End"]);
    await clickChapter("Detail", ".sb-outline-toggle");
    assert.deepEqual(await shownChapters(), ["Start", "Middle", "Detail", "Deep detail", "End"]);

    await clickChapter("Deep detail");
    await until("page 4", async () => (await shownPage()) === 4);
    await clickChapter("Start");
    await until("page 1", async () => (await shownPage()) === 1);
    await clickChapter("Middle", ".sb-outline-toggle");
    assert.deepEqual(await shownChapters(), ["Start", "Middle", "End"]);
    await click(".sb-outline");
    await waitFor("the thumbnails", () => document.querySelector(".page-sidebar-thumb").getClientRects().length > 0);
  });

  test("Settings opens every branch at once", async () => {
    await openChapters(makePdf(labels, chapters));
    await ctrl(",");
    await waitFor("the settings", () => !document.getElementById("settings-modal").classList.contains("hidden"));
    await driver.executeScript(() => document.getElementById("settings-outline-expanded").click());
    await driver.actions().sendKeys(Key.ESCAPE).perform();
    await until("every chapter", async () => (await shownChapters()).length === 5);
  });

  test("chapters follow their pages when the order changes", async () => {
    const file = makePdf(labels, chapters);
    await launch(file);
    await waitForDocument(5);
    await waitForStillPage();
    await selectPage(1);
    await driver.executeScript(() => document.querySelector(".page-sidebar-list").focus());
    await driver.actions().keyDown(Key.CONTROL).sendKeys(Key.ARROW_DOWN).keyUp(Key.CONTROL).perform();
    await savedAs("Beta before Alpha", file, ["Beta", "Alpha", "Gamma", "Delta", "Epsilon"], pageLabels);
    const targets = await readPdf(file, async (page, doc) => {
      if (page.pageNumber > 1) return null;
      const outline = await doc.getOutline();
      const pageOf = async (entry) => (await doc.getPageIndex((typeof entry.dest === "string" ? await doc.getDestination(entry.dest) : entry.dest)[0])) + 1;
      return [await pageOf(outline[0]), await pageOf(outline[1]), await pageOf(outline[1].items[0])];
    });
    assert.deepEqual(targets[0], [2, 1, 3]);
  });
});

describe("tour: pages", () => {
  let outputs;

  before(() => {
    outputs = mkdtempSync(join(tmpdir(), "ezreader-window-e2e-"));
  });

  after(() => {
    rmSync(outputs, { recursive: true, force: true });
  });

  async function openLetters(...labels) {
    const file = makePdf(labels);
    await launch(file);
    await waitForDocument(labels.length);
    await waitForStillPage();
    return file;
  }

  test("dragging a page changes the order, undo and redo follow, and Save writes it", async () => {
    const file = await openLetters("Alpha", "Beta", "Gamma");
    const thumb = (n) => `.page-sidebar-thumb[data-page='${n}'] .page-sidebar-frame`;
    const words = () => driver.executeScript(() => document.querySelector("#viewer-scroll .page-wrapper[data-page='1'] .page-text-layer")?.textContent ?? "");
    await drag(thumb(2), thumb(1));
    await until("Beta first", async () => /Beta/.test(await words()));
    await ctrl("z");
    await until("Alpha first again", async () => /Alpha/.test(await words()));
    await ctrl("y");
    await until("Beta first again", async () => /Beta/.test(await words()));
    await savedAs("the new order", file, ["Beta", "Alpha", "Gamma"], pageLabels);
  });

  test("a PDF and a picture go in after the selected page", async () => {
    const file = await openLetters("Alpha", "Beta");
    const other = join(outputs, "other.pdf");
    copyFileSync(makePdf(["Delta", "Epsilon"]), other);
    await answerCommand("open_pages_dialog", [other]);
    await selectPage(1);
    await menuEntry("edit", /^Insert PDF/);
    await waitForPages(4);
    await savedAs("the pages of the other PDF", file, ["Alpha", "Delta", "Epsilon", "Beta"], pageLabels);

    const picture = join(outputs, "picture.png");
    const png = await driver.executeScript(() => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 60;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#c00";
      ctx.fillRect(0, 0, 60, 60);
      return canvas.toDataURL("image/png").split(",")[1];
    });
    writeFileSync(picture, Buffer.from(png, "base64"));
    await answerCommand("open_images_dialog", [picture]);
    await menuEntry("edit", /picture as a page/);
    await waitForPages(5);
    await ctrl("s");
    await until("five pages in the file", async () => (await pageLabels(file)).length === 5);
    const labels = await pageLabels(file);
    const at = labels.indexOf("");
    assert.deepEqual(labels.filter(Boolean), ["Alpha", "Delta", "Epsilon", "Beta"]);
    assert.equal(await picturesOn(file, at + 1), 1);
  });

  test("Select all, Rotate left and Extract work on every selected page", async () => {
    const file = await openLetters("Alpha", "Beta", "Gamma");
    const turns = (path) => readPdf(path, (page) => page.rotate);
    await menuEntry("edit", /select all pages/);
    await waitFor("three selected pages", () => document.querySelectorAll(".page-sidebar-thumb.selected").length === 3);
    await click(".sb-select-all");
    await waitFor("no selected page", () => document.querySelectorAll(".page-sidebar-thumb.selected").length === 0);
    await selectPage(2);
    await selectPage(3);
    await click(".sb-rotate");
    await savedAs("two turned pages", file, [0, 270, 270], turns);

    const out = join(outputs, "extract.pdf");
    await answerCommand("save_pdf_dialog", out);
    for (const n of [2, 3]) {
      const selected = await driver.executeScript((n) => document.querySelector(`.page-sidebar-thumb[data-page='${n}']`).classList.contains("selected"), n);
      if (!selected) await selectPage(n);
    }
    await menuEntry("edit", /extract selected/);
    await until("the extracted file", async () => existsSync(out) && (await pageLabels(out).catch(() => [])).length === 2);
    assert.deepEqual(await pageLabels(out), ["Beta", "Gamma"]);
    assert.deepEqual(await pageLabels(file), ["Alpha", "Beta", "Gamma"]);
  });

  test("Split writes nothing into a folder that the user did not choose", async () => {
    await openLetters("Alpha", "Beta", "Gamma");
    const folder = join(outputs, "split");
    mkdirSync(folder);
    await answerCommand("pick_directory_dialog", folder);
    await menuEntry("edit", /^split/);
    await click("#split-modal label:has(input[value=custom])");
    await driver.findElement(By.id("split-custom-input")).sendKeys("1-2, 3");
    await click("#split-apply-btn");
    assert.match(await toast(), /Split failed: .*opened or chose/);
    assert.deepEqual(readdirSync(folder), []);
  });
});

describe("tour: annotation tools", () => {
  async function openToMark() {
    const file = makePdf(["Alpha", "Beta"]);
    await launch(file);
    await waitForDocument(2);
    return file;
  }

  test("the pencil draws freely and straight, and the eraser removes a stroke", async () => {
    const file = await openToMark();
    await pickTool("annotate", "pencil");
    await pickOption("Freeform");
    await dragOnPage([0.2, 0.4], [0.5, 0.45]);
    await until("a stroke", async () => (await listedAnnotations()) === 1);
    await pickOption("Straight");
    await dragOnPage([0.2, 0.6], [0.6, 0.6]);
    await until("a line", async () => (await listedAnnotations()) === 2);
    await savedAs("a stroke and a line", file, [["Ink", "Ink"], []], marksOn);
    await pickOption("Eraser");
    await dragOnPage([0.4, 0.55], [0.4, 0.65]);
    await until("the line to go", async () => (await listedAnnotations()) === 1);
    await savedAs("only the stroke", file, [["Ink"], []], marksOn);
  });

  test("shapes: a rectangle, an ellipse and an arrow, with undo, redo and duplicate", async () => {
    const file = await openToMark();
    await pickTool("annotate", "shapes");
    await pickOption("Frame");
    await dragOnPage([0.2, 0.35], [0.4, 0.45]);
    await pickOption("Circle");
    await dragOnPage([0.5, 0.35], [0.7, 0.45]);
    await pickOption("Arrow");
    await dragOnPage([0.2, 0.6], [0.6, 0.7]);
    await until("three shapes", async () => (await listedAnnotations()) === 3);
    await menuEntry("edit", /^undo/);
    await until("two shapes", async () => (await listedAnnotations()) === 2);
    await menuEntry("edit", /^redo/);
    await until("three shapes again", async () => (await listedAnnotations()) === 3);
    await driver.actions().sendKeys(Key.ESCAPE).perform();
    await waitForStillPage();
    await clickPage(0.2, 0.4);
    await menuEntry("edit", /^duplicate/);
    await until("a copy", async () => (await listedAnnotations()) === 4);
    await savedAs("four shapes", file, [["Square", "Circle", "Line", "Square"], []], marksOn);
    assert.ok(!(await strokeColorsOn(file, 1)).includes("#18181b"), "a clean shape has no dark edge");
  });

  test("the style of an arrow is drawn in the file", async () => {
    const file = await openToMark();
    await pickTool("annotate", "shapes");
    await pickOption("Arrow");
    await driver.executeScript(() => document.querySelector(".opt-panel:not([hidden]) .sample-open").click());
    await pickOption("Cartoon");
    await dragOnPage([0.2, 0.6], [0.6, 0.7]);
    await until("an arrow", async () => (await listedAnnotations()) === 1);
    await savedAs("the arrow", file, [["Line"], []], marksOn);
    assert.ok((await strokeColorsOn(file, 1)).includes("#18181b"), "the dark edge of the arrow is in the file");
  });

  test("highlight, underline and strike out the words", async () => {
    const file = await openToMark();
    await pickTool("annotate", "highlight");
    for (const [style, y] of [["Highlight", 0.28], ["Underline", 0.28], ["Strikeout", 0.1]]) {
      await pickOption(style);
      const before = await listedAnnotations();
      await dragOnPage([0.12, y], [style === "Highlight" ? 0.5 : 0.28, y]);
      await until(style, async () => (await listedAnnotations()) !== before);
    }
    await ctrl("s");
    await until("the marks in the file", async () => (await marksOn(file))[0].includes("StrikeOut"));
    assert.ok((await marksOn(file))[0].every((m) => ["Highlight", "Underline", "StrikeOut"].includes(m)));
  });

  test("a sticky note keeps its words in the file", async () => {
    const file = await openToMark();
    await pickTool("annotate", "note");
    await clickPage(0.5, 0.5);
    await waitFor("the text cursor", () => document.activeElement?.isContentEditable || document.activeElement?.tagName === "TEXTAREA");
    await driver.actions().sendKeys("Call the bank").perform();
    await ctrl("s");
    await until("the note in the file", async () => (await annotationTexts(file)).includes("Call the bank"));
  });

  test("a drawn signature goes on the page and stays ready for the next one", async () => {
    const file = await openToMark();
    await pickTool("annotate", "sign");
    await click(".opt-panel:not([hidden]) .sig-new");
    const canvas = await driver.wait(async () => driver.findElement(By.id("signature-canvas")), 5000);
    await waitForStill("#signature-canvas");
    await driver.actions({ async: true })
      .move({ origin: canvas, x: -120, y: 20 }).press()
      .move({ origin: canvas, x: 0, y: -40, duration: 200 })
      .move({ origin: canvas, x: 120, y: 30, duration: 200 })
      .release().perform();
    await click("#sig-place-btn");
    await clickPage(0.5, 0.6);
    await until("the signature", async () => (await listedAnnotations()) === 1);
    await waitFor("the saved signature", () => document.querySelectorAll(".sig-chip").length === 1);
    const before = readFileSync(file).length;
    await ctrl("s");
    await until("a bigger file", async () => readFileSync(file).length > before);
    const stored = await invoke("read_annotations", { filePath: file });
    assert.deepEqual(stored.map((a) => [a.kind, a.page]), [["signature", 1]]);
  });
});

describe("tour: editing tools", () => {
  let outputs;

  before(() => {
    outputs = mkdtempSync(join(tmpdir(), "ezreader-window-e2e-"));
  });

  after(() => {
    rmSync(outputs, { recursive: true, force: true });
  });

  async function openToEdit() {
    const file = makePdf(["Alpha", "Beta"]);
    await launch(file);
    await waitForDocument(2);
    return file;
  }

  test("Edit text replaces the words of the page", async () => {
    const file = await openToEdit();
    await pickTool("edit", "etext");
    await clickPage(0.2, 0.1);
    await waitFor("the text field", () => document.activeElement?.classList.contains("etext-input"));
    await driver.actions().sendKeys("Omega", Key.ENTER).perform();
    await ctrl("s");
    await until("the new word", async () => /Omega/.test((await pdfInfo(file)).text));
    assert.doesNotMatch((await pdfInfo(file)).text, /Alpha/);
  });

  test("stamps and a picture go on the page", async () => {
    const file = await openToEdit();
    await pickTool("edit", "stamp");
    await click("[data-mark=check]");
    await clickPage(0.3, 0.5);
    await click("[data-mark=cross]");
    await clickPage(0.6, 0.5);
    await until("two stamps", async () => (await listedAnnotations()) === 2);
    const picture = join(outputs, "picture.png");
    const png = await driver.executeScript(() => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 60;
      canvas.getContext("2d").fillRect(0, 0, 60, 60);
      return canvas.toDataURL("image/png").split(",")[1];
    });
    writeFileSync(picture, Buffer.from(png, "base64"));
    await answerCommand("open_image_dialog", picture);
    await click("[data-group=image]");
    await click(".opt-panel:not([hidden]) .opt-tile");
    await until("the picture", async () => (await listedAnnotations()) === 3);
    await ctrl("s");
    await until("three annotations in the file", async () => (await invoke("read_annotations", { filePath: file })).length === 3);
  });

  test("Rotate turns this page, then every page", async () => {
    const file = await openToEdit();
    const turns = (path) => readPdf(path, (page) => page.rotate);
    await pickTool("edit", "rotate");
    await click("[data-scope=this]");
    await click("[data-turn='1']");
    await savedAs("page 1 turned", file, [90, 0], turns);
    await click(".opt-panel:not([hidden]) [data-scope=all]");
    await click("[data-turn='-1']");
    await savedAs("both pages turned back", file, [0, 270], turns);
  });

  test("Redact finds and marks every place of a word", async () => {
    const file = await openToEdit();
    await pickTool("edit", "redact");
    await driver.findElement(By.css(".opt-find input")).sendKeys("words", Key.ENTER);
    await until("one mark per page", async () => (await listedAnnotations()) === 2);
    await answerCommand("plugin:dialog|message", "Yes");
    await ctrl("s");
    await until("the word to leave the file", async () => !(await readPdf(file, async (page) => (await page.getTextContent()).items.map((i) => i.str).join(" "))).some((t) => /words/.test(t)));
    assert.equal((await pageLabels(file)).length, 2);
  });

  test("Redact takes every letter of a word and leaves its neighbours", async () => {
    const lines = ["Will illicit lilies lamp MAMMOTH WOMBAT lamp, still", "WWWW the lamps of a small village shine"];
    const text = `BT /F1 20 Tf 23 TL 40 600 Td ${lines.map((line) => `(${line}) Tj T*`).join(" ")} ET`;
    const file = writePdf("neighbours", [
      "<< /Type /Catalog /Pages 2 0 R >>",
      "<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
      "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding /FirstChar 32 /LastChar 126 /Widths [278 278 355 556 556 889 667 191 333 333 389 584 278 333 278 278 556 556 556 556 556 556 556 556 556 556 278 278 584 584 584 556 1015 667 667 722 722 667 611 778 722 278 500 667 556 833 722 778 667 778 722 667 611 722 667 944 667 667 611 278 278 278 469 556 333 556 556 500 556 556 278 556 556 222 222 500 222 833 556 556 556 556 333 500 278 556 500 722 500 500 500 334 260 334 584] >>",
      `<< /Length ${text.length} >>\nstream\n${text}\nendstream`,
    ]);
    await launch(file);
    await waitForDocument(1);
    await pickTool("edit", "redact");
    await driver.findElement(By.css(".opt-find input")).sendKeys("lamp", Key.ENTER);
    await until("the three marks", async () => (await listedAnnotations()) === 3);
    await answerCommand("plugin:dialog|message", "Yes");
    await ctrl("s");
    const words = async () => (await readPdf(file, async (page) => (await page.getTextContent()).items.map((i) => i.str).join(" ")))[0].split(/\s+/).filter(Boolean).join(" ");
    await until("the word to leave the file", async () => !/lamp/.test(await words()));
    assert.equal(await words(), "Will illicit lilies MAMMOTH WOMBAT , still WWWW the s of a small village shine");
  });

  test("Watermark writes a copy and leaves the file as it is", async () => {
    const file = await openToEdit();
    const before = readFileSync(file);
    const out = join(outputs, "watermark.pdf");
    await answerCommand("save_pdf_dialog", out);
    await click("[data-mode=edit]");
    await click("[data-tool=watermark]");
    await waitFor("the preview", () => document.querySelector(".watermark-box .wm-page")?.dataset.ready === "true");
    await driver.findElement(By.css(".watermark-box .wm-text")).sendKeys("a test");
    await click(".watermark-box .btn-primary");
    await until("the copy", async () => existsSync(out) && (await pageLabels(out).catch(() => [])).length === 2);
    assert.deepEqual([await picturesOn(out, 1), await picturesOn(out, 2)], [1, 1]);
    assert.deepEqual(readFileSync(file), before);
  });

  async function openSmallScan() {
    const file = makeScan();
    await launch(file);
    await waitForDocument(1);
    await click("[data-mode=edit]");
    return file;
  }

  async function applyAdjustment(file) {
    const before = readFileSync(file);
    await driver.executeScript(() => document.activeElement?.blur());
    await driver.actions().sendKeys(Key.ENTER).perform();
    await waitFor("the adjust view to close", () => document.getElementById("adjust-view").hidden, 60000);
    await ctrl("s");
    await until("the new page in the file", async () => !readFileSync(file).equals(before));
    assert.equal((await pdfInfo(file)).pages, 1);
  }

  test("Straighten stretches a scanned page from its corners", async () => {
    const file = await openSmallScan();
    const area = await visibleArea(file);
    await click(".edit-tools [data-adjust=straighten]");
    await waitFor("the handles", (css) => !!document.querySelector(css), 10000, ".adj-corner");
    await waitForStill(".adj-corner");
    const corner = await driver.findElement(By.css(".adj-corner"));
    await driver.actions({ async: true })
      .move({ origin: corner }).press()
      .move({ origin: corner, x: 60, y: 60, duration: 250 })
      .release().perform();
    await applyAdjustment(file);
    assert.deepEqual((await visibleArea(file)).map(Math.round), area);
    assert.equal(await picturesOn(file, 1), 1);
  });
});

describe("menus", () => {
  test("each menu opens, lists its commands and closes with Escape", async () => {
    await launch(copyOf("pdf14-mixed-sizes-rotated.pdf"));
    await waitForDocument(4);
    for (const id of ["file", "edit", "view", "tools"]) {
      await click(`[data-menu-id=${id}]`);
      const entries = await waitFor(`the ${id} menu`, (id) => {
        const btn = document.querySelector(`[data-menu-id=${id}]`);
        const menu = btn.nextElementSibling;
        if (getComputedStyle(menu).display === "none" || menu.getBoundingClientRect().height === 0) return 0;
        return [...menu.querySelectorAll(".menu-entry")].filter((e) => !e.disabled).length;
      }, 5000, id);
      assert.ok(entries >= 3, `${id}: ${entries} enabled entries`);
      await driver.actions().sendKeys(Key.ESCAPE).perform();
      await waitFor(`the ${id} menu to close`, (id) => {
        const menu = document.querySelector(`[data-menu-id=${id}]`).nextElementSibling;
        return getComputedStyle(menu).display === "none" || menu.getBoundingClientRect().height === 0;
      }, 5000, id);
    }
  });

  test("View > Two pages per row puts two pages side by side", async () => {
    await launch(copyOf("pdf14-mixed-sizes-rotated.pdf"));
    await waitForDocument(4);
    await click("[data-menu-id=view]");
    await driver.executeScript(() => {
      const entry = document.querySelector("[data-menu-id=view]").nextElementSibling.querySelectorAll(".menu-radio")[1];
      entry.click();
    });
    await waitFor("two pages per row", () => document.querySelector("#viewer-scroll .page-row").querySelectorAll(".page-wrapper").length === 2);
  });

  test("Edit > Rotate turns the page and Save writes it", async () => {
    const file = copyOf("pdf14-mixed-sizes-rotated.pdf");
    const before = await pdfInfo(file);
    await launch(file);
    await waitForDocument(4);
    await click("[data-menu-id=edit]");
    const rotate = await driver.executeScript(() => {
      const entries = [...document.querySelector("[data-menu-id=edit]").nextElementSibling.querySelectorAll(".menu-entry")];
      const e = entries.find((x) => /rotate/i.test(x.textContent));
      e?.click();
      return !!e;
    });
    assert.ok(rotate, "a Rotate entry");
    await ctrl("s");
    assert.match(await toast(), /Saved/);
    const info = await pdfInfo(file);
    assert.equal(info.pages, 4);
    assert.equal(info.rotate, (before.rotate + 90) % 360, "page 1 turned a quarter");
  });

  test("theme toggle switches the whole window", async () => {
    await launch();
    await driver.executeScript(() => document.querySelector(".theme-switch").click());
    await waitFor("the dark theme", () => document.documentElement.dataset.theme === "dark");
  });

  test("opening a file in a new window returns without hanging", async () => {
    const file = copyOf("pdf14-mixed-sizes-rotated.pdf");
    await launch(file);
    await waitForDocument(4);
    assert.equal(await invoke("open_file_in_new_window", { path: file }), null);
    const end = Date.now() + 10000;
    let handles = [];
    while (Date.now() < end) {
      handles = await driver.getAllWindowHandles();
      if (handles.length >= 2) break;
      await sleep(100);
    }
    assert.ok(handles.length >= 2, `expected 2 windows, got ${handles.length}`);
  });
});

describe("books", () => {
  test("opens an EPUB given on the command line and turns its A4 pages", async () => {
    await launch(makeEpub());
    await waitFor("the book", () => !document.getElementById("epub-reader").hidden);
    assert.ok(await driver.executeScript(() => document.getElementById("welcome-screen").classList.contains("hidden")));
    await waitFor("chapter 1", () => document.querySelector(".epub-frame").contentDocument?.querySelector("h1")?.textContent === "Le départ");
    await waitFor("the page count", () => /^1 \/ \d+$/.test(document.querySelector(".epub-position").textContent));
    const total = Number((await driver.executeScript(() => document.querySelector(".epub-position").textContent)).split("/")[1]);
    const layout = await driver.executeScript(() => {
      const d = document.querySelector(".epub-frame").contentDocument;
      const b = getComputedStyle(d.body);
      const h = getComputedStyle(d.documentElement);
      return JSON.stringify({
        ua: navigator.userAgent, cols: b.columnCount, wcols: b.webkitColumnCount, fill: b.columnFill, gap: b.columnGap, bodyH: b.height, htmlH: h.height,
        vars: d.documentElement.getAttribute("style"), scrollW: d.documentElement.scrollWidth, innerH: d.defaultView.innerHeight,
        last: [...d.querySelector(".ez-last").getClientRects()].map((r) => [Math.round(r.left), Math.round(r.top)]),
      });
    });
    assert.ok(total > 3, `expected more A4 pages than chapters, got ${total}: ${layout}`);
    await click(".epub-nav .page-nav-step:last-child");
    await waitFor("page 2", () => document.querySelector(".epub-position").textContent === `2 / ${document.querySelector(".epub-position").textContent.split(" / ")[1]}`);
    await driver.executeScript(() => [...document.querySelectorAll(".epub-toc-entry")].find((b) => b.textContent === "La forêt").click());
    await waitFor("chapter 2 at the top of a page", () => {
      const frame = document.querySelector(".epub-frame");
      const h = [...frame.contentDocument.querySelectorAll("h1")].find((e) => e.textContent === "La forêt");
      const left = h.getBoundingClientRect().left;
      return left >= 0 && left < 794 && h.getBoundingClientRect().top < 200;
    });
    assert.match(await driver.executeScript(() => document.title), /Le Petit Voyageur/);
  });

  test("prints chapters to PDF and puts them together with bookmarks", async (t) => {
    await launch();
    if (!(await invoke("can_print_html_to_pdf", {}))) return t.skip("no webview printing here");
    const page = (title) => `<!doctype html><html><head><meta charset="utf-8"></head><body><h1>${title}</h1>${"<p>Bonjour tout le monde.</p>".repeat(80)}</body></html>`;
    const out = join(tmpdir(), `ezreader-e2e-${Date.now()}-book.pdf`);
    const toc = [
      { label: "Un", path: "c0.xhtml", fragment: "", depth: 0 },
      { label: "Deux", path: "c1.xhtml", fragment: "", depth: 0 },
    ];
    const res = await driver.executeAsyncScript((output, chapters, spine, tocEntries, done) => {
      const id = window.__TAURI_INTERNALS__.transformCallback(() => {});
      window.__TAURI_INTERNALS__.invoke("export_book_pdf", {
        output,
        title: "Livre",
        author: "Moi",
        spine,
        toc: tocEntries,
        chapters,
        progress: `__CHANNEL__:${id}`,
      }).then(done, (e) => done({ error: e && typeof e === "object" ? JSON.stringify(e) : String(e) }));
    }, out, [page("Un"), page("Deux")], ["c0.xhtml", "c1.xhtml"], toc);
    assert.equal(res, null, JSON.stringify(res));
    const task = getDocument({ data: new Uint8Array(readFileSync(out)), isEvalSupported: false, verbosity: 0 });
    const doc = await task.promise;
    try {
      assert.ok(doc.numPages >= 4, `total pages: ${doc.numPages}`);
      assert.deepEqual((await doc.getOutline()).map((o) => o.title), ["Un", "Deux"]);
      const pagesText = [];
      for (let n = 1; n <= doc.numPages; n++) {
        pagesText.push((await (await doc.getPage(n)).getTextContent()).items.map((i) => i.str).join(" "));
      }
      assert.ok(pagesText.some((s) => /Deux/.test(s)));
      assert.equal((await doc.getMetadata()).info.Title, "Livre");
    } finally {
      await task.destroy();
      rmSync(out, { force: true });
    }
  });
});
