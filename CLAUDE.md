# EzReader

## Code style

- Never add comments in code: no line, block or doc comments, in any language (TypeScript, Rust, CSS, HTML, YAML, TOML, shell, PowerShell, Python, NSIS). Name things so the code explains itself, and put explanations in the PR description or in `docs/`.
- Only keep what a tool needs to work: `// @vitest-environment` pragmas, the `/// # Safety` section clippy requires on a public `unsafe fn`, the version label after a pinned action SHA (`@<sha> # v1.2.3`), and shebangs.

## Releases

- Every release needs `docs/release-notes/vX.Y.Z.md` on `main` before Bump & Release runs: the bump workflow refuses to tag without it, and the release workflow puts it at the top of the GitHub release.
- Write it for users, in English, from the PRs merged since the last tag: `## What's new in X.Y.Z`, then `### New`, `### Improvements`, `### Fixes` and `### Under the hood` as needed. Leave out dependency bumps and CI-only changes unless users notice them.
- To add or fix the notes of a release already published, merge the file, then run the Apply release notes workflow with its tag.
