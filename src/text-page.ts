import { CODE_CSS } from "./code-highlight";

export const TEXT_PAGE_CSS = `
:root {
  color-scheme: light;
  --page: #ffffff; --text: #09090b; --quiet: #71717a; --fill: #f4f4f5; --line: #e4e4e7; --mark: #18181b; --mark-text: #fafafa; --button-line: #e4e4e7;
  --code-comment: #63636b; --code-keyword: #7c3aed; --code-string: #166534; --code-number: #a34a07; --code-title: #1d4ed8; --done: #16a34a;
}
:root[data-theme="dark"] {
  color-scheme: dark;
  --page: #09090b; --text: #fafafa; --quiet: #a1a1aa; --fill: #27272a; --line: #27272a; --mark: #fafafa; --mark-text: #18181b; --button-line: #3f3f46;
  --code-comment: #a1a1aa; --code-keyword: #c4b5fd; --code-string: #86efac; --code-number: #fcd34d; --code-title: #93c5fd; --done: #4ade80;
}
html { background: var(--page); }
body { background: var(--page); color: var(--text); }
code, kbd, samp { font-family: Consolas, "Cascadia Mono", ui-monospace, Menlo, "DejaVu Sans Mono", monospace; font-size: 0.875em; }
.ez-code { position: relative; }
.ez-copy { position: absolute; top: 0.375rem; right: 0.375rem; display: grid; place-items: center; width: 1.75rem; height: 1.75rem; padding: 0; border: 1px solid var(--button-line); border-radius: 6px; background: var(--page); color: var(--text); cursor: pointer; }
.ez-copy:hover { background: var(--fill); }
.ez-copy:focus-visible { outline: 2px solid var(--quiet); outline-offset: 2px; }
.ez-copy.done { color: var(--done); }
.ez-copy svg { width: 0.875rem; height: 0.875rem; }
${CODE_CSS}`;

export const escapeHtml = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
