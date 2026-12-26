const PLACES_KEY = "ezreader.pdf.places";
const MAX_PLACES = 200;

type Place = [path: string, page: number];

function isPlace(value: unknown): value is Place {
  return Array.isArray(value) && typeof value[0] === "string" && Number.isInteger(value[1]) && value[1] > 1;
}

export class ReadingPlaces {
  pageOf(path: string): number {
    return this.read().find(([known]) => known === path)?.[1] ?? 1;
  }

  remember(path: string, page: number): void {
    if (this.pageOf(path) === page) return;
    const others = this.read().filter(([known]) => known !== path);
    const places: Place[] = page > 1 ? [[path, page], ...others] : others;
    try {
      localStorage.setItem(PLACES_KEY, JSON.stringify(places.slice(0, MAX_PLACES)));
    } catch {}
  }

  private read(): Place[] {
    try {
      const stored = JSON.parse(localStorage.getItem(PLACES_KEY) ?? "[]") as unknown;
      return Array.isArray(stored) ? stored.filter(isPlace) : [];
    } catch {
      return [];
    }
  }
}
