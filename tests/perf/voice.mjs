import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { checkThresholds, cliOptions, here, percentile, readJson, seededRandom, summarize } from "./harness.mjs";

const { opt } = cliOptions();
const crate = resolve(here, "..", "..", "src-tauri", "voice");
const program = resolve(opt("--program", join(crate, "target", "release", process.platform === "win32" ? "ezreader-voice.exe" : "ezreader-voice")));
const pack = resolve(opt("--voices", join(crate, "pack")));
const outPath = opt("--out", "voice-results.json");
const rounds = Number(opt("--rounds", 1));
const thresholds = readJson("voice-thresholds.json");
for (const path of [program, pack]) if (!existsSync(path)) throw new Error(`${path} is missing: run \`npm run build:voice\` first`);

const SAMPLES_PER_SECOND = 24_000;
const ANSWER_LIMIT_MS = 60_000;
const SENTENCES = {
  en: "The old lighthouse stood at the end of the pier, white and silent.",
  fr: "Le vieux phare se dressait au bout de la jetée, blanc et silencieux.",
  es: "El viejo faro se alzaba al final del muelle, blanco y silencioso.",
  de: "Der alte Leuchtturm stand am Ende des Stegs, weiß und still.",
  it: "Il vecchio faro si ergeva in fondo al molo, bianco e silenzioso.",
  pt: "O velho farol erguia-se no fim do cais, branco e silencioso.",
  nl: "De oude vuurtoren stond aan het einde van de pier, wit en stil.",
};
const ODD_TEXTS = [
  "", " ", "…", "—", "?!?!", "* * *", "日本語", "Привет, мир!", "🙂🙂🙂", "\u0000\u0007", "\u202eabc\u202c", "a", "I.", "é".repeat(60), "e\u0301".repeat(40),
  "a ".repeat(120), "x".repeat(420), "1".repeat(40), "1 ".repeat(30), "9,999,999,999,999.99 €", "$".repeat(50), "MCMXCIX XIV III IV", "14/07/1789 25:61 99.99.9999",
  "((((((((((", "Dr. Mr. Mrs. e.g. i.e. etc.", "https://example.org/a/b?c=d&e=f#g", "C:\\Users\\name\\file.txt", "x = (-b ± √(b² − 4ac)) / 2a", "\"\\\"\\n{\"type\":\"cancel\"}",
  "one  two   three", "tab\tand\nline", "A, b, c, d, e, f, g, h, i, j, k, l, m, n, o, p, q, r, s, t, u, v, w, x, y, z.",
];
const UNREADABLE = [
  "hello", "{", "null", "[]", "{}", '{"type":"open","path":"x"}', '{"type":"speak"}', '{"type":"speak","id":-1,"language":"en","voice":"ashley","text":"no"}',
  '{"type":"speak","id":1,"language":"xx","voice":"ashley","text":"no"}', '{"type":"cancel","through":"all"}', "x".repeat(200_000),
];

const voices = Object.fromEntries(Object.keys(SENTENCES).map((language) => [
  language,
  readdirSync(pack).filter((name) => name.startsWith(`${language}.`) && name.endsWith(".voice")).map((name) => name.split(".")[1]),
]));
const problems = [];
const problem = (text) => { if (problems.length < 40) problems.push(text); };

class Helper {
  replies = new Map();
  waiting = new Map();
  rest = Buffer.alloc(0);
  chunks = [];
  size = 0;
  audio = null;
  lastId = 0;
  speaking = 0;
  closed = false;

  constructor() {
    this.process = spawn(program, ["--voices", pack], { stdio: ["pipe", "pipe", "ignore"] });
    this.process.stdin.on("error", () => {});
    this.process.stdout.on("data", (data) => this.receive(data));
    this.ended = new Promise((done) => this.process.on("close", (code) => {
      this.closed = true;
      for (const { fail } of this.waiting.values()) fail(new Error(`the voice program stopped with code ${code}`));
      done(code);
    }));
  }

  line(text) { this.process.stdin.write(`${text}\n`); }

  say(language, voice, text) {
    const id = ++this.lastId;
    this.replies.set(id, { id, text, asked: performance.now(), firstMs: null, doneMs: null, samples: 0, loudest: 0, ends: null, error: null, finished: false });
    this.line(JSON.stringify({ type: "speak", id, language, voice, text }));
    return id;
  }

  cancel(through = this.lastId) { this.line(JSON.stringify({ type: "cancel", through })); }

  finished(id) {
    const reply = this.replies.get(id);
    if (reply.finished) return Promise.resolve(reply);
    return new Promise((done, stop) => {
      const timer = setTimeout(() => fail(new Error(`no answer for sentence ${id} after ${ANSWER_LIMIT_MS / 1000} s`)), ANSWER_LIMIT_MS);
      const settle = (act) => (value) => { clearTimeout(timer); this.waiting.delete(id); act(value); };
      const fail = settle(stop);
      if (this.closed) { fail(new Error("the voice program is closed")); return; }
      this.waiting.set(id, { done: settle(done), fail });
    });
  }

  speak(language, voice, text) { return this.finished(this.say(language, voice, text)); }

  receive(data) {
    this.chunks.push(data);
    this.size += data.length;
    if (this.audio && this.size < this.audio.bytes) return;
    let buffer = Buffer.concat(this.chunks);
    for (;;) {
      if (this.audio) {
        if (buffer.length < this.audio.bytes) break;
        this.sound(this.audio.id, buffer.subarray(0, this.audio.bytes));
        buffer = buffer.subarray(this.audio.bytes);
        this.audio = null;
      }
      const end = buffer.indexOf(10);
      if (end < 0) break;
      this.reply(JSON.parse(buffer.subarray(0, end).toString("utf8")));
      buffer = buffer.subarray(end + 1);
    }
    this.chunks = [buffer];
    this.size = buffer.length;
  }

  sound(id, bytes) {
    const reply = this.replies.get(id);
    reply.firstMs ??= performance.now() - reply.asked;
    reply.samples += bytes.length / 2;
    for (let at = 0; at < bytes.length; at += 32) reply.loudest = Math.max(reply.loudest, Math.abs(bytes.readInt16LE(at)));
  }

  reply(message) {
    const reply = this.replies.get(message.id);
    if (!reply) { problem(`an answer for the unknown sentence ${message.id}`); return; }
    if (reply.finished || message.id < this.speaking) problem(`${message.type} for sentence ${message.id} came after sentence ${this.speaking}`);
    this.speaking = message.id;
    if (message.type === "audio") { this.audio = message; return; }
    if (message.type === "words") { reply.ends = message.ends; return; }
    if (message.type === "error") reply.error = message.message;
    reply.finished = true;
    reply.doneMs = performance.now() - reply.asked;
    this.waiting.get(message.id)?.done(reply);
  }

  memoryMb() {
    if (process.platform !== "win32") {
      const kb = /VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${this.process.pid}/status`, "utf8"));
      return Number(kb[1]) / 1024;
    }
    const bytes = execFileSync("powershell.exe", ["-NoProfile", "-Command", `(Get-Process -Id ${this.process.pid}).PrivateMemorySize64`], { encoding: "utf8" });
    return Number(bytes) / 2 ** 20;
  }

  async close() {
    this.process.stdin.end();
    const code = await this.ended;
    if (code !== 0) problem(`the voice program ended with code ${code}`);
  }
}

const random = seededRandom();
const pick = (list) => list[Math.floor(random() * list.length)];
const pause = (ms) => new Promise((done) => setTimeout(done, ms));
const seconds = (reply) => reply.samples / SAMPLES_PER_SECOND;

function checkWords(reply) {
  const words = reply.text.split(" ").length;
  if (reply.ends?.length !== words) problem(`${reply.ends?.length} word ends for ${words} words: ${JSON.stringify(reply.text.slice(0, 40))}`);
  if (reply.ends?.some((end, i) => end < (reply.ends[i - 1] ?? 0))) problem(`the words go back: ${JSON.stringify(reply.text.slice(0, 40))}`);
}

function checkSpoken(reply, name) {
  checkWords(reply);
  if (reply.error) problem(`${name}: ${reply.error}`);
  else if (seconds(reply) < 1 || seconds(reply) > 12 || reply.loudest < 1600) problem(`${name}: ${seconds(reply).toFixed(1)} s of sound, loudest ${reply.loudest}`);
}

async function everyVoice(helper, results) {
  const speeds = [], loads = [], firsts = [];
  for (const [language, names] of Object.entries(voices)) {
    if (names.length !== 2) problem(`${language} has ${names.length} voices`);
    for (const [i, voice] of names.entries()) {
      const reply = await helper.speak(language, voice, SENTENCES[language]);
      checkSpoken(reply, `${language} ${voice}`);
      if (i === 0) loads.push(reply.firstMs);
      else firsts.push(reply.firstMs);
      speeds.push(seconds(reply) / ((reply.doneMs - (i === 0 ? reply.firstMs : 0)) / 1000));
    }
  }
  results.voices_silent = Object.values(voices).flat().length - speeds.filter((speed) => speed > 0).length;
  results.first_sound_new_language_ms = Math.max(...loads);
  results.first_sound_ms = percentile(firsts, 50);
  results.voice_seconds_per_speech_second = 1 / Math.min(...speeds);
}

async function skipping(helper, results) {
  const { en: [first, second] } = voices;
  await helper.speak("en", first, SENTENCES.en);
  const waits = [];
  let late = 0;
  for (let burst = 0; burst < 10 * rounds; burst++) {
    const skipped = [];
    for (let i = 0; i < 12; i++) {
      skipped.push(helper.say("en", pick([first, second]), `${SENTENCES.en} Number ${i}.`));
      if (random() < 0.5) await pause(random() * 90);
      helper.cancel();
    }
    const heard = skipped.map((id) => helper.replies.get(id).samples);
    const kept = await helper.speak("en", first, SENTENCES.en);
    checkSpoken(kept, "the sentence after the skipped ones");
    waits.push(kept.firstMs);
    late = Math.max(late, ...skipped.map((id, i) => (helper.replies.get(id).samples - heard[i]) / SAMPLES_PER_SECOND));
  }
  results.sentences_skipped = 10 * rounds * 12;
  results.first_sound_after_skips_p95_ms = percentile(waits, 95);
  results.sound_after_cancel_seconds = late;
}

async function oddTexts(helper, results) {
  let longest = 0;
  const marks = [..." .,;:!?'\"()[]{}«»–—…%€$£°§/\\|@#&*+=<>~^_`", ..."abcxyzABCXYZéèçñßœÆøłđı0123456789ΩЖ中🙂\u00ad\u200b\u0301"];
  const made = Array.from({ length: 12 * rounds }, () => Array.from({ length: 1 + Math.floor(random() * 60) }, () => pick(marks)).join(""));
  const languages = Object.keys(voices);
  const texts = [...ODD_TEXTS, ...made];
  for (const [i, text] of texts.entries()) {
    const language = languages[Math.floor((i / texts.length) * languages.length)];
    const reply = await helper.speak(language, pick(voices[language]), text);
    checkWords(reply);
    if (reply.error) problem(`${language} cannot read ${JSON.stringify(text.slice(0, 60))}: ${reply.error}`);
    longest = Math.max(longest, seconds(reply) / Math.max(20, text.length));
  }
  results.odd_texts = texts.length;
  results.odd_text_seconds_per_letter = longest;
}

async function unreadable(helper) {
  for (const line of UNREADABLE) helper.line(line);
  const stranger = await helper.speak("en", "nobody", SENTENCES.en);
  if (!stranger.error) problem("a voice that does not exist gave no error");
  checkSpoken(await helper.speak("en", voices.en[0], SENTENCES.en), "the sentence after the unreadable requests");
}

async function longReading(helper, results) {
  const [voice] = voices.fr;
  const first = await helper.speak("fr", voice, SENTENCES.fr);
  const started = performance.now();
  let spoken = 0, gap = 0, before = 0;
  const marks = [];
  const count = 30 * rounds;
  const ids = Array.from({ length: 3 }, () => helper.say("fr", voice, SENTENCES.fr));
  for (let i = 0; i < count; i++) {
    const reply = await helper.finished(ids[i]);
    ids.push(helper.say("fr", voice, SENTENCES.fr));
    if (reply.samples !== first.samples) problem(`the same sentence took ${reply.samples} samples, then ${first.samples}`);
    const now = performance.now() - started;
    gap = Math.max(gap, (now - before) / 1000 / seconds(reply));
    before = now;
    spoken += seconds(reply);
    if (i === 9 || i === count - 1) marks.push(helper.memoryMb());
  }
  helper.cancel();
  results.long_reading_speech_seconds = spoken;
  results.long_reading_slowest_ratio = gap;
  results.memory_growth_long_reading_mb = marks[1] - marks[0];
}

async function changingLanguage(helper, results) {
  const memory = [];
  for (let round = 0; round < 1 + rounds; round++) {
    for (const language of Object.keys(voices)) checkSpoken(await helper.speak(language, voices[language][1], SENTENCES[language]), `${language} again`);
    memory.push(helper.memoryMb());
  }
  results.memory_growth_language_change_mb = memory[memory.length - 1] - memory[0];
  results.memory_mb = Math.max(...memory);
}

async function comingAndGoing(results) {
  const slow = [];
  for (let i = 0; i < 5 * rounds; i++) {
    const helper = new Helper();
    const id = helper.say("en", voices.en[0], SENTENCES.en);
    helper.say("en", voices.en[0], SENTENCES.en);
    await pause(random() * 900);
    const asked = performance.now();
    await helper.close();
    slow.push(performance.now() - asked);
    if (helper.replies.get(id).finished && !helper.replies.get(id).samples) problem("a sentence ended without a sound");
  }
  results.stop_ms = Math.max(...slow);
}

function mp3Seconds(path) {
  const bytes = readFileSync(path);
  const at = Math.max(bytes.indexOf("Xing"), bytes.indexOf("Info"));
  if (at < 0 || bytes[0] !== 0xff) return 0;
  return (bytes.readUInt32BE(at + 8) * 576) / SAMPLES_PER_SECOND;
}

function mp3Writer(path, speed) {
  const writer = spawn(program, ["--voices", pack, "--mp3", path, "--speed", String(speed)], { stdio: ["pipe", "pipe", "ignore"] });
  writer.stdin.on("error", () => {});
  const line = (request) => writer.stdin.write(`${JSON.stringify(request)}\n`);
  const answers = [];
  const seen = [];
  let rest = "";
  writer.stdout.on("data", (data) => {
    const lines = (rest + data).split("\n");
    rest = lines.pop();
    answers.push(...lines.map((text) => JSON.parse(text)));
    for (const notify of seen) notify();
  });
  const ended = new Promise((done) => writer.on("close", done));
  const firstAnswer = new Promise((done) => seen.push(done));
  return { line, answers, ended, firstAnswer, stop: () => writer.stdin.end() };
}

async function writeMp3(path, speed, sentences) {
  const writer = mp3Writer(path, speed);
  sentences.forEach(([language, voice, text], i) => {
    writer.line({ type: "speak", id: i + 1, language, voice, text });
    writer.line({ type: "pause", seconds: 0.35 });
  });
  writer.line({ type: "finish" });
  const code = await writer.ended;
  if (code !== 0) problem(`the MP3 at speed ${speed} ended with code ${code}`);
  if (writer.answers.some((answer, i) => answer.type !== "done" || answer.id !== i + 1) || writer.answers.length !== sentences.length) {
    problem(`the MP3 at speed ${speed} answered ${JSON.stringify(writer.answers).slice(0, 200)}`);
  }
  return code === 0 ? mp3Seconds(path) : 0;
}

async function mp3Files(helper, results) {
  const folder = mkdtempSync(join(tmpdir(), "ezreader-voice-mp3-"));
  try {
    const all = Object.entries(voices).map(([language, [voice]]) => [language, voice, SENTENCES[language]]);
    const odd = ODD_TEXTS.slice(0, 12).map((text) => ["en", voices.en[0], text]);
    let spoken = 0;
    for (const [language, voice, text] of all) spoken += seconds(await helper.speak(language, voice, text)) + 0.35;
    const started = performance.now();
    const normal = await writeMp3(join(folder, "normal.mp3"), 1, all);
    results.mp3_seconds_per_speech_second = (performance.now() - started) / 1000 / spoken;
    const fast = await writeMp3(join(folder, "fast.mp3"), 2, [...all.slice(0, 2), ...odd, ...all.slice(2, 3)]);
    results.mp3_length_error_seconds = Math.abs(normal - spoken);
    if (fast < 2) problem(`the fast MP3 lasts ${fast} s`);

    const path = join(folder, "stopped.mp3");
    const writer = mp3Writer(path, 1);
    for (let id = 1; id <= 200; id++) writer.line({ type: "speak", id, language: "en", voice: voices.en[0], text: SENTENCES.en });
    writer.line({ type: "finish" });
    await writer.firstAnswer;
    const asked = performance.now();
    writer.stop();
    await writer.ended;
    results.mp3_stop_ms = performance.now() - asked;
    if (existsSync(path)) problem("a stopped MP3 left a file behind");
    const nowhere = mp3Writer(join(folder, "missing", "a.mp3"), 1);
    if (await nowhere.ended === 0) problem("an MP3 in a missing folder gave no error");
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

const results = {};
const started = performance.now();
const helper = new Helper();
const parts = { everyVoice, skipping, oddTexts, unreadable, longReading, changingLanguage, mp3Files };
try {
  for (const [name, part] of Object.entries(parts)) {
    const from = performance.now();
    await part(helper, results);
    console.log(`${name}: ${((performance.now() - from) / 1000).toFixed(1)} s`);
  }
  await helper.close();
  await comingAndGoing(results);
} catch (error) {
  problem(error.message);
  helper.process.kill();
}
results.problems = problems.length;
results.test_seconds = (performance.now() - started) / 1000;

const { rows, failed } = checkThresholds(results, thresholds, 34);
if (problems.length) console.log(`\nProblems:\n  ${problems.join("\n  ")}`);
writeFileSync(outPath, JSON.stringify({ results, thresholds, problems, date: new Date().toISOString() }, null, 2));
summarize("Voice stress test", rows, problems.length ? `\n${problems.map((text) => `- ${text}`).join("\n")}\n` : "");
process.exit(failed ? 1 : 0);
