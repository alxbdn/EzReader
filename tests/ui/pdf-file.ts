export interface TextAt { x: number; y: number; size: number; text: string }

export const PAGE = { width: 612, height: 792 };

export function pdfFile(pages: readonly (readonly TextAt[])[], info = "", drawing = ""): Buffer {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${5 + i * 2} 0 R`).join(" ")}] >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    `<< ${info} >>`,
  ];
  pages.forEach((lines, i) => {
    const content = lines
      .map(({ x, y, size, text }) => `BT /F1 ${size} Tf ${x} ${PAGE.height - y} Td (${text.replace(/[\\()]/g, "\\$&")}) Tj ET`)
      .concat(drawing)
      .join("\n");
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE.width} ${PAGE.height}] /Resources << /Font << /F1 3 0 R >> >> /Contents ${6 + i * 2} 0 R >>`,
      `<< /Length ${Buffer.byteLength(content, "latin1")} >>\nstream\n${content}\nendstream`,
    );
  });
  let file = "%PDF-1.7\n";
  const offsets = objects.map((object, i) => {
    const at = Buffer.byteLength(file, "latin1");
    file += `${i + 1} 0 obj\n${object}\nendobj\n`;
    return at;
  });
  const xref = Buffer.byteLength(file, "latin1");
  file += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((at) => `${String(at).padStart(10, "0")} 00000 n \n`).join("")}`;
  file += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 4 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(file, "latin1");
}

function column(x: number, y: number, lines: readonly string[]): TextAt[] {
  return lines.map((text, i) => ({ x, y: y + i * 16, size: 11, text }));
}

const moved = (text: string) => [...text].filter((c) => c !== " ").map((c) => String.fromCharCode(c.charCodeAt(0) - 29)).join("");

export function garbledForm(): Buffer {
  const post = (x: number, height: number) => `${x} 640 m ${x} ${640 + height} l S`;
  const ticks = Array.from({ length: 11 }, (_, i) => post(74 + i * 20, 5));
  return pdfFile(
    [column(54, 114, ["Surname of the member", "Please write in capital letters"].map(moved))],
    "",
    ["0.5 w", "54 640 m 294 640 l S", post(54, 14), post(294, 14), ...ticks].join("\n"),
  );
}

export function garbledPaper(): Buffer {
  return pdfFile([column(54, 140, [
    "The old lighthouse stood at the end of the pier, white and silent.",
    "Every ship knew its lamp and every sailor trusted its light.",
  ].map(moved))]);
}

export function harbourPaper(): Buffer {
  const header = (n: number): TextAt[] => [
    { x: 54, y: 36, size: 9, text: "Harbour Studies" },
    { x: 300, y: 760, size: 9, text: String(n) },
  ];
  return pdfFile([
    [
      ...header(1),
      { x: 54, y: 90, size: 22, text: "The lights of the harbour" },
      ...column(54, 140, [
        "The old lighthouse stood at the end of",
        "the pier, white and silent. Every ship",
        "knew its lamp and every sailor trusted",
        "its steady turning light.",
        "The keeper climbed the stairs at dusk.",
        "He counted the steps to stay awake and",
        "wrote the number down in a small red",
        "book that nobody else could read.",
      ]),
      ...column(324, 140, [
        "On stormy nights the bell rang as well.",
        "Its sound went further than the lamp",
        "when the fog covered the whole bay.",
        "Fishermen used it to find the entrance",
        "of the channel between the two rocks.",
        "One evening the lamp went dark because",
        "the oil had not been delivered to the",
        "island for more than three weeks and",
      ]),
      { x: 54, y: 700, size: 6, text: "1" },
      { x: 58, y: 703, size: 8, text: "The bell is now in the town museum." },
    ],
    [
      ...header(2),
      ...column(54, 90, [
        "nobody had thought to warn the keeper.",
        "The ships waited outside until morning.",
      ]),
      ...column(54, 560, ["The town never forgot that long night."]),
    ],
  ], "/Title (The lights of the harbour)");
}
