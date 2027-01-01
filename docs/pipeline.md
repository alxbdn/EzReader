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
| `coverage` | Did a part of the app lose its tests? |

No test compares screenshots ([ADR 0018](adr/0018-no-test-compares-screenshots.md)). A person looks at the before and after pictures of each pull request that changes the interface.

## Add a feature

Put the test in the folder of its kind. The pipeline finds it there, without a change to a workflow.

| You add | Test | Other step |
|---------|------|------------|
| A rule or a calculation | `src/__tests__/`, or a Rust test next to the code | None |
| A button or a dialog | `tests/ui/` | None |
| An action that reads or writes a file | A Rust test and one scenario in `tests/e2e/` | None |
| A bug fix | A test that fails before the fix | None |
| A file format | A valid sample in `src-tauri/tests/corpus/` or `fixtures/` | Add a fuzz target |
| A folder | | Add it to `.github/ci-paths.json` |
| Code that saves, redacts, signs, encrypts or updates | A Rust test and one scenario in `tests/e2e/` | Add it to the `sensitive` zone |

`scripts/ci-plan.test.mjs` makes sure that these rules stay true. It fails if:

- a job of a pull request is not in the list of `CI required`;
- a test of `checks.yml` does not run on `main`;
- another workflow starts on a pull request or on a push to `main`;
- a file belongs to no part of the map, or the map names a file that does not exist.
