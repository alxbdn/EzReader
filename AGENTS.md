# EzReader

## Code

- Omit code comments in every language; use clear names, and put rationale in PR descriptions or `docs/`. Keep only tool-required directives (`// @vitest-environment`, `/// # Safety` on public `unsafe fn`, pinned action labels `@<sha> # v1.2.3`, shebangs).
- Add every new UI string to all 20 locales in `src/i18n.ts`.
- Keep EzReader local and offline (only the GitHub release check touches the network).
- Take every file path in a Tauri command as a `crate::grants::RequestedPath`, and turn it into a granted path with `.file()?` (read and write), `.reading()?` (read only) or `.folder()?`. Functions that open or write a file for a command take `&GrantedFile`, `&ReadOnlyFile` or `&GrantedFolder`, not a `&str` or a `&Path`. Add a test that the command refuses a path that was not granted.
- Build Tauri windows off the UI thread (`#[tauri::command(async)]`, `async fn`, or `spawn_blocking`) so Windows WebView2 stays responsive.
- Never install a global keyboard hook (`WH_KEYBOARD_LL`) in Windows helpers such as Quick Look; antivirus tools flag it as a keylogger. Track focus with `SetWinEventHook` and claim keys with `RegisterHotKey` only while they are needed. Give every shipped `.exe` version info and the app icon.

## UI

- Follow the `ez-design` skill for any UI change (CSS, dialogs, toolbars, panels, icons, welcome screen, UI copy).
- Before you code a UI change, show Alex mockups of it in light and dark, every time.
- For a new interaction (drag, resize, preview), agree on a mockup or a two-line spec before coding it.
- Attach before/after screenshots, light and dark, to every PR that changes the UI.

## Workflow

- Write commits, PR titles, PR descriptions, branch names and docs in English.
- Never commit or push credentials (tokens, passwords, private keys, `.env` files) or personal data (a private email address, a phone number, a postal address). This repository is public. The rule covers files, commit and squash messages, tags, PRs, issues, comments, logs and screenshots.
- Before each commit, push and merge, read the diff and the message for them. Take the `Signed-off-by` address from `git config user.email`, never from your context, and make sure that it is a GitHub noreply address.
- If a secret or a personal address gets out, tell Alex at once. A new commit does not remove it from the history, and an exposed credential must be revoked.
- Branch from `origin/main`, include an automated regression test, and open one focused PR per change.
- Never put Claude session links (`claude.ai/code/session_...`) or `Claude-Session:` lines in commits, PRs, issues or comments.
- Merge your own PR once every check is green, it has no conflicts and no reviewer requested changes. Do not merge while a check is still running.
- Say in the PR body whether the change was tested on Windows. A flaky E2E job may be re-run once; never skip or disable a test to get green.
- Delete a branch (local and remote) once its PR merges so only `main` and the active work branch exist.
- Sign commits with `git commit -s` and end each commit message with the trailer of the agent that wrote it, so GitHub shows its avatar next to the author. The email picks the avatar; the name can be your short model name:
  - Claude: `Co-Authored-By: Claude <noreply@anthropic.com>` (GitHub account `claude`).
  - Codex or GPT: `Co-Authored-By: Codex <noreply@openai.com>` (GitHub account `codex`).
  - Antigravity or Gemini: Google has no GitHub account for it, so add no trailer. `noreply@google.com` and `antigravity@google.com` belong to unrelated GitHub users. Name the agent in the PR body instead.
- Keep these trailers in the squash commit message when you merge, and sign the PR body with your short model name alongside the human author.
- Obey these rules when you use the work of a contributor (a PR or code from a fork):
  - Keep the original commits. Do not change them.
  - If you use only a part of a commit, make a new commit with the contributor as its author.
  - Put your corrections in separate commits.
  - Include the last commit of the PR. GitHub then shows the PR as merged.
  - Merge with a merge commit. Do not squash.
  - After the merge, make sure that `git log` on `main` shows the contributor as the author.
- Do not run tests, linters or builds on Alex's computer when GitHub Actions runs them. Push the branch, open the PR, and read the checks there. The local checks in `.github/CONTRIBUTING.md` are for other contributors. Run locally, once, only what CI cannot do.

## CI pipeline

Read `docs/pipeline.md` before you change a workflow or add a type of test.

- Put the test of a feature where its kind lives; do not add a workflow for it. Logic: `src/__tests__/` or a Rust test next to the code. Button or dialog: `tests/ui/`. Action that reads or writes a file: a Rust test and one scenario in `tests/e2e/`. File format: a valid sample and a fuzz target. Program or library that ships: `scripts/install-test.ps1` and `scripts/sbom.mjs`.
- For a bug fix, add a test that fails before the fix.
- Add a new folder to `.github/ci-paths.json`. List code that saves, redacts, signs, encrypts or updates in its `sensitive` zone.
- Write each test job one time, in `checks.yml`, and add it to the list in `main.yml`.
- `CI required` is the only required check. Add each new job of `pull-request.yml` to its `needs`.
- Put a check longer than 10 minutes in `main.yml` or `release.yml`, except for sensitive code.
- Repair a red `main` before other work.

## CI and dependencies

- macOS runs in one job only: `macos-dmg.yml` builds a universal DMG on `macos-latest`, called by `release.yml` on `v*` tags or by `workflow_dispatch`. Never add macOS jobs to PR or `main` push CI (runner shortages, cost; see #130, #131, #182, #195, #218). The DMG builds in parallel; only the final `publish` job waits for `macos-attach`.
- Bump Tauri as one manual PR that moves the `@tauri-apps/*` npm packages and the `tauri*` crates to the same minor; Dependabot ignores their minor and major updates.
- `windows` crate majors wait until `webview2-com` supports them.
- Keep the Playwright Docker image in `checks.yml` on the same version as `@playwright/test` in `package.json`.

## Releases

- Never start a release (Bump & Release or a tag push) without Alex's go-ahead.
- Add `docs/release-notes/vX.Y.Z.md` on `main` before running Bump & Release, and wait for a green `main`.
- Try a change of the release workflows with a manual run of Release on `main`. It publishes nothing.
- Write user-facing English notes from PRs merged since the last tag in STE style (`asd-ste100` skill: <=25-word active-voice sentences in simple tenses, lists for 3+ items, verified with `scripts/ste-lint.py`).
- Layout: `## What's new in X.Y.Z`, then `### New`, `### Improvements`, `### Fixes`, `### Under the hood` as needed. Fix published release notes by merging the file and running Apply release notes with the tag.

## References

- **When each test runs, and how to add one**: read `docs/pipeline.md`.
- **Names for documents, annotations, pages and books**: use the words of `GLOSSARY.md`.
- **Why things are the way they are**: read `docs/adr/` before you change a decision, and add an ADR when a choice is hard to reverse, surprising and a real trade-off.
- **Architecture, modules, Explorer add-in, quick-look**: read `architecture.md`.
- **Coverage targets and DCO**: read `.github/CONTRIBUTING.md`.
- **Threat model, grants, CSP, updater**: read `.github/SECURITY.md` and `docs/security/assurance-case.md`.
