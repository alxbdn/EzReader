import { describe, expect, it } from "vitest";
import { isGarbled } from "../garbled-text";

const PROSE = "The keeper climbed the stairs at dusk. He counted the steps to stay awake and wrote the number down in a small red book that nobody else could read.";
const shifted = (text: string, by: number) => [...text].map((c) => String.fromCharCode(c.charCodeAt(0) + by)).join("");

describe("isGarbled", () => {
  it.each([
    ["the glyph numbers of an old printer driver", "6/\u0001J\u000e\r\u000f\r\u0019\u00063\u0001\u000f\u0006\u0001\u001e\u000b,\r\u001e\u0012\u001e\u0001\u0011\u0006\u0001\u0017\u0006\u000b\u0012 cette copie"],
    ["unknown characters", "\ufffd\ufffd\ufffdt \ufffd\ufffd\ufffd\ufffdy"],
    ["letters of a private alphabet", shifted(PROSE.replace(/ /g, ""), 0xe000)],
    ["letters moved along the alphabet", shifted(PROSE.replace(/ /g, ""), -29)],
    ["signs in place of letters", "/&+(+1(!J)(3'''($+/+'!L3'(3$+!#'/$)'(!/((,!M+-3'!D'($!6/J3,)3''+/)3I('(!:-)(((!B/C/&+(+1(!J)(3'''($+/+'!L3"],
  ])("finds %s", (_, text) => expect(isGarbled(text)).toBe(true));

  it.each([
    ["prose", PROSE],
    ["French", "Il n'est pas très agréable d'être caressée par des mains rugueuses. Une fois par semaine, gommez vos mains avec du gros sel mélangé à de l'huile d'olive."],
    ["Polish", "W Szczebrzeszynie chrząszcz brzmi w trzcinie i Szczebrzeszyn z tego słynie, że krzyk stamtąd słychać, a wół go pyta, po co tam tak brzęczy."],
    ["Vietnamese", "Tất cả mọi người sinh ra đều được tự do và bình đẳng về nhân phẩm và quyền lợi. Mọi con người đều được tạo hoá ban cho lý trí và lương tâm."],
    ["Russian", "Все люди рождаются свободными и равными в своём достоинстве и правах. Они наделены разумом и совестью."],
    ["Japanese", "すべての人間は、生まれながらにして自由であり、かつ、尊厳と権利とについて平等である。"],
    ["code", "for (let i = 0; i < pages.length; i++) { const found = await read(pages[i]); if (!found) continue; result.push({ page: i + 1, text: found.text }); }"],
    ["a table of figures", "2019 1 204,50 € 12 % 2020 1 310,75 € 14 % 2021 1 402,10 € 15 % 2022 1 533,00 € 17 % 2023 1 610,20 € 18 %"],
    ["a list with symbol bullets", "\uf0b7 First point of the list \uf0b7 Second point of the list \uf0b7 Third point of the list"],
    ["a page number", " 12 "],
  ])("accepts %s", (_, text) => expect(isGarbled(text)).toBe(false));
});
