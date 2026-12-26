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
const APP = process.env.EZREADER_APP ?? join(root, "src-tauri", "target", "debug", exe);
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
  if (driver && (t.passed === false || process.exitCode)) {
    try {
      writeFileSync(join(SHOTS, `${t.name.replace(/[^\w-]+/g, "_")}.png`), await driver.takeScreenshot(), "base64");
    } catch {}
    if (process.platform === "win32") {
      try {
        const lines = execFileSync("powershell", ["-NoProfile", "-Command", "Get-CimInstance Win32_Process | Where-Object { $_.Name -like 'ezreader*' } | ForEach-Object { $_.CommandLine }"], { encoding: "utf8" });
        writeFileSync(join(SHOTS, `${t.name.replace(/[^\w-]+/g, "_")}.cmdline.txt`), lines);
      } catch {}
    }
  }
  await driver?.quit().catch(() => {});
  driver = undefined;
  await stopDriver();
});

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

async function click(css) {
  const el = await driver.findElement(By.css(css));
  try {
    await driver.wait(async () => (await el.isDisplayed()) && (await el.isEnabled()), 5000);
  } catch (e) {
    throw new Error(`${css} cannot be clicked: ${await whyNotClickable(el)}`, { cause: e });
  }
  await el.click();
}

async function answerSystemQuestions(answer) {
  await driver.executeScript((answer) => {
    const send = window.fetch;
    window.systemQuestions = [];
    window.fetch = (url, options) => {
      if (!decodeURIComponent(String(url)).includes("plugin:dialog|message")) return send(url, options);
      window.systemQuestions.push(String(url));
      return Promise.resolve(new Response(JSON.stringify(answer), { headers: { "content-type": "application/json", "Tauri-Response": "ok" } }));
    };
  }, answer);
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
  const rect = () => driver.executeScript((css) => {
    const r = document.querySelector(css).getBoundingClientRect();
    return [r.x, r.y, r.width, r.height].map(Math.round).join(",");
  }, css);
  let last = await rect();
  for (let i = 0; i < 50; i++) {
    await sleep(500);
    const now = await rect();
    if (now === last) return;
    last = now;
  }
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
    await ctrl(",");
    await waitFor("the settings", () => !document.getElementById("settings-modal").classList.contains("hidden"));
    await driver.executeScript(() => {
      const s = document.getElementById("settings-lang");
      s.value = "fr";
      s.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await waitFor("French menus", () => document.querySelector("[data-menu-id=file]").textContent.trim() === "Fichier");
    const open = await driver.findElement(By.css("#welcome-open-btn")).getText();
    assert.match(open, /Ouvrir/);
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
    await driver.executeScript(() => document.querySelectorAll("#viewer-scroll .page-wrapper")[2].scrollIntoView());
    const opened = await waitFor("the page to be remembered", () => JSON.parse(localStorage.getItem("ezreader.pdf.places") ?? "[]").find(([, page]) => page === 3)?.[0]);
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
});

describe("pages", () => {
  test("a page goes out, a blank page goes in, and Save writes both", async () => {
    const file = copyOf("pdf14-mixed-sizes-rotated.pdf");
    await launch(file);
    await waitForDocument(4);
    await waitForStillPage();
    await driver.actions().move({ origin: await driver.findElement(By.css(".page-sidebar-thumb[data-page='1']")) }).perform();
    await click(".page-sidebar-thumb[data-page='1'] .page-sidebar-check");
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
    const corner = await driver.wait(async () => (await driver.findElements(By.css(".adj-handle.se")))[0], 10000);
    await waitForStill(".adj-cropbox");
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
    const page = await driver.findElement(By.css("#viewer-scroll .page-wrapper"));
    const { width, height } = await page.getRect();
    await driver.actions({ async: true })
      .move({ origin: page, x: Math.round(-width * 0.45), y: Math.round(-height * 0.45) }).press()
      .move({ origin: page, x: Math.round(width * 0.3), y: Math.round(-height * 0.3), duration: 250 })
      .release().perform();
    await answerSystemQuestions("Yes");
    await ctrl("s");
    await waitFor("the redaction question", () => window.systemQuestions.length === 1);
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
    await sleep(800);
    await ctrl("s");
    assert.match(await toast(), /Saved/);
    const info = await pdfInfo(file);
    assert.equal(info.pages, 4);
    assert.equal(info.rotate, (before.rotate + 90) % 360, "page 1 turned a quarter");
  });

  test("Settings > dark theme switches the whole window", async () => {
    await launch();
    await ctrl(",");
    await waitFor("the settings", () => !document.getElementById("settings-modal").classList.contains("hidden"));
    await driver.executeScript(() => {
      const s = document.getElementById("settings-theme");
      s.value = "dark";
      s.dispatchEvent(new Event("change", { bubbles: true }));
    });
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
    await click("#epub-reader .epub-bar-side .tb-square");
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
