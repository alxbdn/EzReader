import { crc32 } from "node:zlib";
import { CHAPTER_DROP } from "../../src/epub-pages";

function zip(files: Record<string, string>): Buffer {
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = Buffer.from(text, "utf8");
    const nameBytes = Buffer.from(name, "utf8");
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4);
    entry.writeUInt16LE(20, 6);
    entry.writeUInt32LE(crc, 16);
    entry.writeUInt32LE(data.length, 20);
    entry.writeUInt32LE(data.length, 24);
    entry.writeUInt16LE(nameBytes.length, 28);
    entry.writeUInt32LE(offset, 42);
    locals.push(local, nameBytes, data);
    central.push(entry, nameBytes);
    offset += local.length + nameBytes.length + data.length;
  }
  const dir = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, dir, end]);
}

const chapter = (n: number, extra = "") => `<html xmlns="http://www.w3.org/1999/xhtml"><head><title>${n}</title></head><body>
<h1 id="top">Chapter ${n}</h1>
${Array.from({ length: 60 }, (_, i) => `<p>Paragraph ${i + 1} of chapter ${n}, with enough words to fill a line of the reader.</p>`).join("\n")}
<h2 id="later">Later in chapter ${n}</h2>
${extra}
<p>End of chapter ${n}.</p>
</body></html>`;

export function testBook(): Buffer {
  return zip({
    mimetype: "application/epub+zip",
    "META-INF/container.xml": `<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`,
    "OEBPS/content.opf": `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Test Book</dc:title><dc:language>en</dc:language></metadata>
<manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/><item id="c2" href="c2.xhtml" media-type="application/xhtml+xml"/><item id="c3" href="c3.xhtml" media-type="application/xhtml+xml"/></manifest>
<spine><itemref idref="c1"/><itemref idref="c2"/><itemref idref="c3"/></spine></package>`,
    "OEBPS/nav.xhtml": `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol>
<li><a href="c1.xhtml">One</a></li><li><a href="c2.xhtml">Two</a><ol><li><a href="c2.xhtml#later">Two, later</a></li></ol></li><li><a href="c3.xhtml">Three</a></li></ol></nav></body></html>`,
    "OEBPS/c1.xhtml": chapter(1, `<p><a href="c3.xhtml#later">Jump to three</a> · <a href="https://example.org/">Site</a></p>`),
    "OEBPS/c2.xhtml": chapter(2),
    "OEBPS/c3.xhtml": chapter(3),
  });
}

export function bigBook(small = 600, huge = 6000): Buffer {
  const files: Record<string, string> = {};
  const items: string[] = [];
  const nav: string[] = [];
  for (let i = 0; i < small; i++) {
    files[`OEBPS/s${i}.xhtml`] = `<html xmlns="http://www.w3.org/1999/xhtml"><body><h2>Section ${i}</h2><p>Short section ${i} with a common needle word.</p></body></html>`;
    items.push(`s${i}`);
    nav.push(i % 50 === 0 ? `<li><a href="s${i}.xhtml">Part ${i / 50}</a><ol>` : "", `<li><a href="s${i}.xhtml">Section ${i}</a></li>`, i % 50 === 49 || i === small - 1 ? "</ol></li>" : "");
  }
  files["OEBPS/huge.xhtml"] = `<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>Huge</h1>${Array.from({ length: huge }, (_, i) => `<p>Line ${i} of the huge chapter, needle.</p>`).join("")}<p>Last line of the book.</p></body></html>`;
  items.push("huge");
  nav.push(`<li><a href="huge.xhtml">Huge</a></li>`);
  return zip({
    mimetype: "application/epub+zip",
    "META-INF/container.xml": `<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`,
    "OEBPS/content.opf": `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Big Book</dc:title><dc:language>en</dc:language></metadata>
<manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>${items.map((id) => `<item id="${id}" href="${id}.xhtml" media-type="application/xhtml+xml"/>`).join("")}</manifest>
<spine>${items.map((id) => `<itemref idref="${id}"/>`).join("")}</spine></package>`,
    "OEBPS/nav.xhtml": `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol>${nav.join("")}</ol></nav></body></html>`,
    ...files,
  });
}

const page = (body: string) => `<html xmlns="http://www.w3.org/1999/xhtml"><head><title>x</title></head><body>${body}</body></html>`;
const lines = (n: number, label: string) => Array.from({ length: n }, (_, i) => `<p>${label} line ${i + 1}, with enough words to fill a line.</p>`).join("");
const PHOTO = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="600"><rect width="400" height="600" fill="#c84"/></svg>`;

export function layoutBook(): Buffer {
  const parts = {
    c1: page(`<h1 id="title" style="margin-top:4em">Chapter one</h1><div style="height:${760 - CHAPTER_DROP}px"></div><h2 id="low">Low heading</h2>${lines(40, "Low")}`),
    c2: page(`<h1>Chapter two</h1><div style="height:${760 - CHAPTER_DROP}px"></div><h2 id="kept">Short ending</h2><p>The last line of chapter two.</p>`),
    r1: page(`<p class="photo"><img src="photo.svg" alt=""/></p><h2 id="fits">Recipe that fits</h2><div class="steps" style="height:960px"></div><p id="fits-end">Serve the dish.</p>`),
    r2: page(`<p class="photo"><img src="photo.svg" alt=""/></p><h2 id="spills">Long recipe</h2><div style="height:1500px"></div><p id="spills-end">Serve the long dish.</p>`),
    r3: page(`<p class="photo"><img src="photo.svg" alt=""/></p><h2>Next recipe</h2><p>Short.</p>`),
    t1: page(`<h1>Tables</h1>${[30, 45, 53, 70].map((w) => `<div id="w${w}">${Array.from({ length: 3 }, () => `<table style="width:${w}%"><tr><td>Calories</td><td>${w}</td></tr></table>`).join(" ")}</div>`).join("")}`),
    t2: page(`<h1>Soupe au poulet</h1><hr/><table id="narrow-table" style="width:30%"><tr><td>Calories</td><td>597</td></tr><tr><td>Protéines</td><td>40 g</td></tr><tr><td>Glucides</td><td>28 g</td></tr><tr><td>Fibres</td><td>7 g</td></tr><tr><td>Sodium</td><td>2218 mg</td></tr></table><p id="ing-first">15 ml d'huile d'olive</p><p>1 oignon coupé en dés</p><p>4 tomates italiennes coupées en huit</p><p>15 ml d'ail haché</p><p>1,5 litre de bouillon de poulet réduit en sodium</p><hr/><div id="wrapped-box"><table id="wrapped-table" style="width:30%"><tr><td>Calories</td><td>432</td></tr><tr><td>Protéines</td><td>10 g</td></tr><tr><td>Glucides</td><td>46 g</td></tr></table></div><p id="wrapped-ing">45 ml de beurre, 1 oignon haché, 15 ml d'ail haché, 625 ml de maïs surgelé et 1 lime.</p><hr/><table id="wide-table" style="width:65%"><tr><td>Wide</td><td>Table</td></tr></table><p id="wide-after">Text that stays below a wide table because it exceeds the float width threshold.</p>`),
    b1: page(`<h1>Callouts</h1><div id="bar-split" style="border-left:1px solid #888"><h3 id="bar-heading" style="margin:0">J'♥ aussi...</h3><p id="bar-body" style="margin-left:16px">Avec une autre viande</p><p style="margin-left:16px">Pour préparer ce plat, utilisez une autre viande de votre choix.</p></div><div id="bar-nested" style="border-left:1px solid #999"><h3 id="nested-heading" style="margin:0">J'♥ aussi...</h3><div id="nested-body" style="border-left:1px solid #666;padding-left:16px"><p>Avec une autre viande</p></div></div><h3 id="sib-heading" style="border-left:1px solid #999;padding-left:0">Le saviez-vous ?</h3><div id="sib-body" style="border-left:1px solid #666;padding-left:18px"><p>Que signifie « carne asada » ?</p><p>À l'origine, une viande qui a subi une cuisson lente.</p></div><blockquote id="bar-plain" style="border-left:2px solid #888;padding-left:0;margin-left:0"><p id="bar-plain-p">Plain left-bordered quote without padding.</p></blockquote>`),
  };
  const ids = Object.keys(parts);
  return zip({
    mimetype: "application/epub+zip",
    "META-INF/container.xml": `<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`,
    "OEBPS/content.opf": `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Layout Book</dc:title><dc:language>en</dc:language></metadata>
<manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="photo" href="photo.svg" media-type="image/svg+xml"/>${ids.map((id) => `<item id="${id}" href="${id}.xhtml" media-type="application/xhtml+xml"/>`).join("")}</manifest>
<spine>${ids.map((id) => `<itemref idref="${id}"/>`).join("")}</spine></package>`,
    "OEBPS/nav.xhtml": `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol>${ids.map((id) => `<li><a href="${id}.xhtml">${id}</a></li>`).join("")}</ol></nav></body></html>`,
    "OEBPS/photo.svg": PHOTO,
    ...Object.fromEntries(ids.map((id) => [`OEBPS/${id}.xhtml`, parts[id as keyof typeof parts]])),
  });
}

export function storyBook(): Buffer {
  const story = [
    ["The old lighthouse stood at the end of the pier, white and silent.", "Every evening, Marianne climbed the one hundred and twenty-eight steps to light the lamp, and then she watched the boats come home."],
    ["That evening, however, one ship was missing.", "Where had it gone?"],
    ["She waited for a long time with her hands on the cold rail.", "The wind had turned, and the sea already smelled of rain."],
    ["Far away, a light appeared at last between two waves.", "Marianne counted the flashes, as her father had taught her."],
  ].map((sentences) => `<p>${sentences.join(" ")}</p>`).join("\n");
  const chapterOf = (title: string) => page(`<h1>${title}</h1>${story}`);
  return zip({
    mimetype: "application/epub+zip",
    "META-INF/container.xml": `<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`,
    "OEBPS/content.opf": `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>The last keeper</dc:title><dc:language>en</dc:language></metadata>
<manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/><item id="c2" href="c2.xhtml" media-type="application/xhtml+xml"/></manifest>
<spine><itemref idref="c1"/><itemref idref="c2"/></spine></package>`,
    "OEBPS/nav.xhtml": `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol><li><a href="c1.xhtml">The pier</a></li><li><a href="c2.xhtml">The light</a></li></ol></nav></body></html>`,
    "OEBPS/c1.xhtml": chapterOf("The pier"),
    "OEBPS/c2.xhtml": chapterOf("The light"),
  });
}
