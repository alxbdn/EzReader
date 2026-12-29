const PARTS = [
  "chapter|part|book|act|scene|section|volume|appendix|episode",
  "chapitre|partie|livre|acte|scène|tome|annexe|épisode",
  "capítulo|parte|libro|acto|escena|sección|volumen|tomo|apéndice|anexo|episodio",
  "kapitel|teil|buch|akt|szene|abschnitt|band|anhang|folge",
  "capitolo|atto|scena|sezione|appendice|allegato",
  "livro|ato|cena|seção|secção|apêndice|episódio",
  "hoofdstuk|deel|boek|bedrijf|afdeling|bijlage|aflevering",
].join("|");
const LABEL = new RegExp(`^(?:${PARTS})\\s+[\\p{L}\\d-]+[.:]?$`, "iu");
const NUMBER = /^(?:\d{1,3}(?:\.\d{1,3})*|[IVXLC]{1,7})[.):]?$/u;

export function isTitleLabel(text: string): boolean {
  const label = text.replace(/\s+/g, " ").trim();
  return NUMBER.test(label) || LABEL.test(label);
}
