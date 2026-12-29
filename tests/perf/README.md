# Load test

`tests/perf/stress.mjs` checks that EzReader stays fast and does not leak on a very
large document. CI runs it on every pull request (`.github/workflows/perf.yml`).

What it does:

1. `make-big-pdf.mjs` writes a 1500-page PDF (no dependencies): text and
   vector charts on most pages, a colour picture every 10th page, and a scan
   (full-page picture, no text) every 5th page, which the app reads in the
   background with OCR.
2. The built front end (`dist/`) runs in headless Chromium, the engine of
   WebView2. The Rust side is replaced by canned answers; OCR answers after
   250 ms with 40 lines of words, like the Windows engine on a page.
3. The PDF is opened, then each round reads fast with the wheel (~100
   pages), jumps to 30 random pages, zooms in and out 36 times, and reads
   back up. Quick test: 3 rounds. Weekly soak test: 15 rounds, 3000 pages.
4. Memory (PSS of every browser process, from `/proc`), JS heaps, canvas
   pixels, DOM nodes, CPU and response times are measured. The job fails
   when one goes past `thresholds.json`.

| Measure | What it catches |
|---|---|
| `open_ms` | Time from launch to the first page drawn |
| `jump_p95_ms`, `zoom_p95_ms` | Slow redraws after a jump or a zoom step |
| `memory_peak_mb`, `memory_opened_mb` | Memory of the whole app (all processes) |
| `memory_leak_per_round_mb` | Memory that keeps growing round after round |
| `heap_leak_per_round_mb`, `pdf_worker_heap_end_mb` | JS objects kept alive (page, pdf.js worker) |
| `canvas_peak_mb` | Page bitmaps not given back when pages scroll away |
| `dom_nodes_growth_per_page` | Page elements kept after a new layout, per page of the document: a page keeps its layers once drawn, so the total grows with the pages visited |
| `cpu_idle_percent` | Work still running when nothing happens |
| `page_errors` | Uncaught errors in the page |

Run it locally (Linux, for the memory figures): `npm run test:perf`.
`PERF_VERBOSE=1` also prints the memory of each process.
`--rounds N` sets the number of rounds.

## Several documents in tabs

`tests/perf/tabs.mjs` opens several large PDFs at once, each in its own tab, most of them
already annotated, and goes round the tabs: on each tab it waits for the document to come
back, jumps to 8 pages, scrolls, and draws a rectangle. At the end every tab is saved and
the annotations sent to the save are counted. `.github/workflows/perf-tabs.yml` runs it.

After the tab rounds, the side by side rounds (`splitRounds` in the profile, `--split-rounds N`
on the command line) pair each tab with the one before it: Ctrl+Shift+\\ shows both, a
rectangle is drawn on the left document, a click on the right document swaps them, a
rectangle is drawn on the new left document, and Ctrl+Shift+\\ closes the view. These
rectangles are counted in the save check too. `quick` runs 1 side by side round and `soak` runs 3.

| Profile | When | Tabs | Pages | Annotations | Rounds |
|---|---|---:|---:|---:|---:|
| `quick` | Every pull request and push to `main` | 4 | 2,900 | 21,000 | 3 |
| `soak` | Every release tag, and on demand | 8 | 6,000 | 50,000 | 10 |

The documents of each profile are in `tabs-profiles.json`: page count, annotations per
page (highlights, ink with 50 to 200 points, text, shapes, notes, stamps, signatures),
`inkHeavy` for mostly ink, `scanEvery: 1` for a scanned document read by the OCR. The
annotations are handed to the app as if read from the file.

| Measure | What it catches |
|---|---|
| `open_all_ms` | Time to open every tab |
| `switch_p95_ms` | Time from Ctrl+Tab to the page where the tab was left drawn again |
| `split_open_p95_ms` | Time from Ctrl+Shift+\\ to the right document drawn |
| `split_swap_p95_ms` | Time from a click on the right document to both documents drawn in their new place |
| `jump_p95_ms` | Slow redraws after a jump in an annotated document |
| `memory_peak_mb`, `memory_leak_per_round_mb` | Memory of the whole app, and memory that keeps growing round after round |
| `heap_leak_per_round_mb` | JS objects kept alive between rounds (tabs in the background, undo history) |
| `dom_nodes_growth_after_round_1` | Page elements left behind by a tab that was hidden |
| `pdf_worker_heap_end_mb` | Documents of hidden tabs not given back by pdf.js |
| `annotations_lost` | Annotations missing from the save, after all the tab switches |
| `dirty_tabs_lost` | Tabs with a drawn annotation no longer marked as changed |
| `wrong_document_shown` | A tab showing another document, or the wrong page count |

Limits are in `tabs-thresholds.json`.

Idle CPU is measured 12 s after the last save. With 8 heavy tabs, V8 runs one or two
"reduce memory" collections over the whole heap about 8 s after the work stops; they
take about 0.6 s of CPU once and are not work the app keeps doing. A window that
starts earlier catches them and reads 9 to 20 %. Run it locally: `npm run test:perf:tabs`, with
`--profile soak` for the long one and `--rounds N` to change the number of rounds.

## Voices of Read aloud

`tests/perf/voice.mjs` drives the real voice program and its voice files, without the window.
`install-test.yml` runs it after it builds the installer, because no other job has the voices.
It takes about one minute.

1. All 14 voices say a sentence.
2. 120 sentences are asked and cancelled in bursts, as with fast clicks on "Next sentence".
3. Odd texts are read: no word, one letter 120 times, other alphabets, control characters, long numbers, random marks.
4. Requests that are not readable are sent, then a normal one.
5. The same sentence is read 30 times without a stop. Each reading must give the same sound.
6. The language changes 14 times.
7. The program is closed while it speaks, 5 times.

| Measure | What it catches |
|---|---|
| `first_sound_ms`, `first_sound_new_language_ms` | Wait before the voice starts, with the language in memory and with a new one |
| `voice_seconds_per_speech_second`, `long_reading_slowest_ratio` | A voice that is slower than real time, which makes holes in the reading |
| `first_sound_after_skips_p95_ms`, `sound_after_cancel_seconds` | Cancelled sentences that still take time |
| `odd_text_seconds_per_letter` | A text that makes the voice speak without an end |
| `memory_growth_long_reading_mb`, `memory_growth_language_change_mb` | Memory that is not given back |
| `stop_ms` | A program that stays after the reading stops |
| `mp3_seconds_per_speech_second`, `mp3_length_error_seconds`, `mp3_stop_ms` | An MP3 file that is slow to make, that loses or repeats speech, or that does not stop |
| `problems` | A crash, no answer in 60 s, answers in the wrong order, word ends that go back, a silent voice |

Limits are in `voice-thresholds.json`. Run it locally on Windows: `npm run build:voice`, then
`npm run test:perf:voice`. `--rounds N` makes every part except the first N times longer.

## Welcome screen

`tests/perf/welcome.mjs` measures the moving dots on the welcome screen. It slows the
processor through the DevTools protocol, with and without a GPU, at 1080p and 4K. CI does not
run it because the times depend on the machine; `src/__tests__/welcome-dots.test.ts` holds the
limits that do not. Run it on a computer that does nothing else:

```
npm run build
node tests/perf/welcome.mjs
```

`--dist <folder>` measures another build, to compare two versions. `--only "4K"` keeps the
scenarios whose name contains the text. `--css "<rules>"` adds styles, to find what a part of
the screen costs.

| Measure | What it catches |
|---|---|
| `frame p50 ms`, `frame p95 ms` | Time between frames while the pointer moves and clicks |
| `repaints/s` | Speed of the dots. A low value with fast frames means that the dots went static |
| `script p50 ms`, `script p95 ms` | Time in the animation callback |
| `main thread %` | Script, canvas drawing and canvas copy together |
| `all CPU %` | All browser processes. Measured at normal speed only: the slowdown itself uses the processor |
| `callbacks/s, pointer at rest` | A loop that does not stop when the pointer rests |
| `s to stop after leave` | How long the loop runs after the pointer leaves |
