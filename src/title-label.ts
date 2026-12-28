const LABEL = /^(?:chapter|chapitre|part|partie|book|livre|act|acte|scene|scène|section|volume|tome|appendix|annexe|épisode|episode)\s+[\p{L}\d-]+[.:]?$/iu;
const NUMBER = /^(?:\d{1,3}(?:\.\d{1,3})*|[IVXLC]{1,7})[.):]?$/u;

export function isTitleLabel(text: string): boolean {
  const label = text.replace(/\s+/g, " ").trim();
  return NUMBER.test(label) || LABEL.test(label);
}
