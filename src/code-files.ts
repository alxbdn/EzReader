import { fileNameOf } from "./file-paths";

const PLAIN = "";

const LANGUAGE_EXTENSIONS: Record<string, readonly string[]> = {
  bash: ["sh", "bash", "zsh"],
  c: ["c", "h"],
  cpp: ["cpp", "cc", "cxx", "hpp", "hh", "hxx"],
  csharp: ["cs"],
  css: ["css"],
  dart: ["dart"],
  diff: ["diff", "patch"],
  go: ["go"],
  ini: ["toml", "ini", "cfg", "conf", "env", "properties", "editorconfig"],
  java: ["java"],
  javascript: ["js", "mjs", "cjs", "jsx"],
  json: ["json", "jsonc", "json5", "ipynb"],
  kotlin: ["kt", "kts"],
  lua: ["lua"],
  makefile: ["mk"],
  php: ["php"],
  powershell: ["ps1", "psm1", "psd1"],
  python: ["py", "pyw", "pyi"],
  r: ["r"],
  ruby: ["rb"],
  rust: ["rs"],
  scss: ["scss", "less"],
  sql: ["sql"],
  swift: ["swift"],
  typescript: ["ts", "mts", "cts", "tsx"],
  xml: ["xml", "xsd", "xsl", "vue", "svelte", "csproj"],
  yaml: ["yaml", "yml"],
  [PLAIN]: ["log", "csv", "tsv", "lock", "bat", "cmd", "rst", "tex", "gitignore", "gitattributes", "dockerignore"],
};

const LANGUAGE_NAMES: Record<string, string> = {
  dockerfile: "dockerfile",
  makefile: "makefile",
  license: PLAIN,
  readme: PLAIN,
};

const LANGUAGES = new Map(Object.entries(LANGUAGE_EXTENSIONS).flatMap(([language, all]) => all.map((ext) => [ext, language] as const)));

export const CODE_EXTENSIONS: readonly string[] = [...LANGUAGES.keys()];

export function codeLanguage(path: string): string | null {
  const name = fileNameOf(path).toLowerCase();
  const ext = /\.([^.]+)$/.exec(name)?.[1];
  return (ext === undefined ? LANGUAGE_NAMES[name] : LANGUAGES.get(ext)) ?? null;
}
