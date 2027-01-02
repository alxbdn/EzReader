# Pipeline

Four GitHub Actions workflows check EzReader. Each one has its own moment.

| Workflow | Moment | What it does |
|----------|--------|--------------|
| `pull-request.yml` | Before a merge | Runs the tests of the changed files. Target: 10 minutes |
| `main.yml` | After a merge | Runs every test and the slow checks |
| `release.yml` | On a version tag | Builds, tests and publishes the packages |
| `weekly.yml` | On Monday | Looks for new known vulnerabilities and updates the OpenSSF Scorecard |

`checks.yml` holds the tests. It never starts alone: the four workflows call it with a list of jobs. Thus each test is written one time.

## Before a merge

```mermaid
flowchart LR
  sort[Sort the changed files] --> tests[Tests of these files, at the same time] --> required[CI required]
```

`scripts/ci-plan.mjs` reads the changed files and `.github/ci-paths.json`. This map gives the jobs of each part of the project.

| Change | Jobs |
|--------|------|
| A document | None |
| The interface | Unit tests, browser tests, real app on Windows, CodeQL for TypeScript |
| The Rust code | Rust tests, PDF corpus, unit tests, real app on Windows |
| Sensitive code: save, redact, sign, passwords, updates | Every test, also on Linux, with fuzzing and CodeQL for Rust |
| A file that the map does not know | Every test |

`CI required` is the only check that GitHub requires. It fails if one chosen job fails or stops. A job that the map did not choose does not block it.

A new push to the pull request stops the run of the previous push.

## After a merge

`main.yml` runs every test again, because two good pull requests can break each other. It also runs the checks that are too slow for a pull request:

- the speed of a document of 1,500 pages and of several tabs;
- the AppImage, with each of its voices;
- the coverage and its floors (`coverage-floor.json`).

A new merge stops the run of the previous merge. If `main` is red, find the pull request in the merges since the last green run.

## The tests

| Job | Question that it answers |
|-----|--------------------------|
| `frontend` | Does each function of the interface give the correct result? |
| `ui` | Do the buttons and dialogs work in a browser? The Tauri side and the voice are replaced by stubs |
| `rust`, `linux-unit` | Does the Rust code read and write PDFs correctly, and refuse files that the user did not choose? |
| `e2e-windows`, `e2e-linux` | Does the real app open, annotate, save, sign and redact? |
| `corpus` | Do qpdf and PDF.js accept the files that EzReader writes? |
| `fuzz` | Does a broken file crash the code that opens it? |
| `deps` | Does a dependency have a known vulnerability or a license that we do not accept? |
| `codeql` | Does the code contain a known type of security error? |
| `perf`, `perf-tabs` | Did the app become slower, or does it keep memory? |
| `coverage-rust`, `coverage` | Did a part of the app lose its tests? |

When a test of `ui` or of the real app fails, its job keeps a recording in the artifacts of the run:

| Artifact | Content |
|----------|---------|
| `ui-failures-*` | A picture of each failed test, and the text on the page |
| `e2e-failures-*` | A picture of the page, the address, the state and the loaded files of the page, and the logs of the driver. On Windows, also a picture of the window on the screen |

On Windows, compare the picture of the page with the picture of the window. If only the page is white, the driver is attached to the wrong page. If the two are white, the app did not start correctly.

The browser tests keep no Playwright trace. A trace records each test, makes them slower, and hides errors of timing.

The coverage does not run a test a second time. `frontend` and each part of `ui` measure the code that their tests use, and `coverage` adds the results (`tests/ui/merge.mjs`).

No test compares screenshots ([ADR 0018](adr/0018-no-test-compares-screenshots.md)). A person looks at the before and after pictures of each pull request that changes the interface.

## A release

Alex starts a release with *Bump & Release*. It refuses to make the tag if `main` is not green on this commit, or if the release notes are missing.

```mermaid
flowchart LR
  ready[Ready to release] --> build[Build: Windows, macOS, Linux]
  ready --> tests[Tests of the release]
  tests --> reports[Reports and SBOM]
  build --> install[Install test]
  install --> draft[Draft]
  reports --> draft
  draft --> publish[Publish]
```

- **Build**: the setup `.exe` and the Store `.msix`, the universal `.dmg`, the `.AppImage`. GitHub signs the origin of each file (SLSA).
- **Tests of the release**, during the build:
  - the real app on Windows, with the optimizations of a release, and an MP3 file made by a real voice;
  - ten minutes of broken files for each fuzz target;
  - longer speed tests;
  - two builds of the same code, which must give the same file.
- **Install test**: install, upgrade from the previous release, open a PDF, hear each voice, uninstall.
- **Documents**: `ezreader.cdx.json` is the list of all the parts of the app, its voices and its models (`scripts/sbom.mjs`). `ezreader-reports.zip` holds the security report and the performance report.

`publish` needs every job. One red job stops the release.

The published app refuses a WebDriver, so a test cannot control it. The tests use a copy with the same optimizations that accepts one (`CARGO_PROFILE_RELEASE_DEBUG_ASSERTIONS`). The install test checks the published files themselves.

To try the release without publishing, run *Release* from `main` by hand. It uses a version 99 and stops before the draft.

The setup `.exe` uses zlib. LZMA needed eight more minutes, because the voices, which are most of the file, do not compress.

## Add a feature

Put the test in the folder of its kind. The pipeline finds it there, without a change to a workflow.

| You add | Test | Other step |
|---------|------|------------|
| A rule or a calculation | `src/__tests__/`, or a Rust test next to the code | None |
| A button or a dialog | `tests/ui/` | None |
| An action that reads or writes a file | A Rust test and one scenario in `tests/e2e/` | None |
| A bug fix | A test that fails before the fix | None |
| A file format | A valid sample in `src-tauri/tests/corpus/` or `fixtures/` | Add a fuzz target |
| A program or a library that ships with the app | `scripts/install-test.ps1` | Add it to `scripts/sbom.mjs` |
| A folder | | Add it to `.github/ci-paths.json` |
| Code that saves, redacts, signs, encrypts or updates | A Rust test and one scenario in `tests/e2e/` | Add it to the `sensitive` zone |

`scripts/ci-plan.test.mjs` and `scripts/sbom.test.mjs` make sure that these rules stay true. They fail if:

- a job of a pull request is not in the list of `CI required`;
- a test of `checks.yml` does not run on `main`;
- another workflow starts on a pull request or on a push to `main`;
- a release can make its draft before one of its jobs is finished;
- a program of the app is not in the SBOM;
- a file belongs to no part of the map, or the map names a file that does not exist.
