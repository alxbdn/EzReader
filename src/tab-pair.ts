export class TabPair {
  private ids: readonly [number, number] | null = null;

  get members(): readonly [number, number] | null { return this.ids; }

  has(id: number): boolean {
    return !!this.ids && this.ids.includes(id);
  }

  set(first: number, second: number): void {
    this.ids = first === second ? null : [first, second];
  }

  clear(): void {
    this.ids = null;
  }

  partnerOf(id: number | null): number | null {
    if (id === null || !this.ids) return null;
    const [first, second] = this.ids;
    if (id === first) return second;
    if (id === second) return first;
    return null;
  }

  keepOnly(existing: readonly number[]): void {
    if (this.ids && !this.ids.every((id) => existing.includes(id))) this.ids = null;
  }
}
