# EzReader

## Code

- Omit code comments in every language; use clear names, and put rationale in PR descriptions or `docs/`. Keep only tool-required directives (`// @vitest-environment`, `/// # Safety` on public `unsafe fn`, pinned action labels `@<sha> # v1.2.3`, shebangs).
- Add every new UI string to all 20 locales in `src/i18n.ts`.
- Keep EzReader local and offline (only the GitHub release check touches the network).
- Check every file path in a Tauri command with `crate::grants::check` or `crate::grants::check_all`.
- Build Tauri windows off the UI thread (`#[tauri::command(async)]`, `async fn`, or `spawn_blocking`) so Windows WebView2 stays responsive.

## Workflow

- Branch from `origin/main`, include an automated regression test, and open one focused PR per change.
- Delete a branch (local and remote) once its PR merges so only `main` and the active work branch exist.
- Sign commits with `git commit -s` and a `Co-Authored-By:` trailer using your short model name (e.g. `Neon`, `Claude O55`), and sign the PR body with your short model name alongside the human author.
- Run the local CI checks (`npm run build`, `npm test`, `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test`, plus `src-tauri/shell-ext` when modified) before opening or updating a PR.

## Releases

- Add `docs/release-notes/vX.Y.Z.md` on `main` before running Bump & Release.
- Write user-facing English notes from PRs merged since the last tag in STE style (`asd-ste100` skill: <=25-word active-voice sentences in simple tenses, lists for 3+ items, verified with `scripts/ste-lint.py`).
- Layout: `## What's new in X.Y.Z`, then `### New`, `### Improvements`, `### Fixes`, `### Under the hood` as needed. Fix published release notes by merging the file and running Apply release notes with the tag.

## References

- **Architecture, modules, Explorer add-in, quick-look**: read `architecture.md`.
- **Coverage targets and DCO**: read `.github/CONTRIBUTING.md`.
- **Threat model, grants, CSP, updater**: read `.github/SECURITY.md` and `docs/security/assurance-case.md`.
