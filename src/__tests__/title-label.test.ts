import { expect, it } from "vitest";
import { isTitleLabel } from "../title-label";

it("knows the line above a title", () => {
  for (const label of ["Chapter 1", "CHAPITRE PREMIER", "Partie II.", "IV", "2.1", "12.", "Capítulo IV", "KAPITEL 3", "Capitolo primo", "Seção 2", "Hoofdstuk 12."]) expect(isTitleLabel(label), label).toBe(true);
  for (const title of ["The Adventures of", "Chapter 1 The boy", "Parting words", "Il", "Introduction", "Bandiera rossa"]) expect(isTitleLabel(title), title).toBe(false);
});
