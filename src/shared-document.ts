import type { BookReader, Place } from "./books";
import type { DocKind, ShownDocument } from "./doc-workspace";
import type { Book } from "./epub-book";

export interface ParkedReading {
  readonly file: string;
  readonly place: Place | null;
}

export type ParkedTab<P> = { readonly pdf: P } | { readonly reading: ParkedReading };

export interface ReaderHost {
  current(): BookReader | undefined;
  readerFor(book: Book): BookReader;
  load(file: string): Promise<Book>;
  failed(file: string, err: unknown): void;
  canLeave(): boolean;
}

export class SharedDocument<P> implements ShownDocument<ParkedTab<P>> {
  private pdfOnScreen = false;

  constructor(private readonly pdf: ShownDocument<P>, private readonly readers: ReaderHost) {}

  private get reader(): BookReader | undefined { return this.readers.current(); }

  isOpen(): boolean { return this.reader !== undefined || this.pdf.isOpen(); }
  title(): string | null { return this.reader?.title ?? this.pdf.title(); }
  kind(): DocKind { return this.reader?.kind ?? this.pdf.kind(); }
  isDirty(): boolean { return !this.reader && this.pdf.isDirty(); }
  canLeave(): boolean { return this.reader ? this.readers.canLeave() : this.pdf.canLeave(); }
  canOpen(): boolean { return this.reader ? this.readers.canLeave() : this.pdf.canOpen(); }

  fileOf(parked: ParkedTab<P> | null): string | null {
    if (parked) return "pdf" in parked ? this.pdf.fileOf(parked.pdf) : parked.reading.file;
    return this.reader ? this.reader.file : this.pdf.fileOf(null);
  }

  park(): ParkedTab<P> | null {
    const { reader } = this;
    if (reader) return { reading: { file: reader.file, place: reader.place } };
    const pdf = this.pdf.park();
    if (!pdf) return null;
    this.pdfOnScreen = true;
    return { pdf };
  }

  async show(parked: ParkedTab<P>): Promise<boolean> {
    if ("pdf" in parked) {
      this.reader?.close();
      this.pdfOnScreen = false;
      return this.pdf.show(parked.pdf);
    }
    const { file, place } = parked.reading;
    await this.emptyWindow();
    try {
      await this.read(file, await this.readers.load(file), place);
      return true;
    } catch (err) {
      this.readers.failed(file, err);
      return false;
    }
  }

  async openReading(file: string, book: Book): Promise<void> {
    await this.emptyWindow();
    await this.read(file, book, null);
  }

  clear(): void {
    if (this.reader) this.reader.close();
    else this.pdf.clear();
  }

  async close(): Promise<void> {
    this.reader?.close();
    this.pdfOnScreen = false;
    await this.pdf.close();
  }

  drop(): void {
    if (!this.reader) this.pdf.drop();
  }

  async settleUnsaved(): Promise<boolean> {
    return this.reader ? this.readers.canLeave() : this.pdf.settleUnsaved();
  }

  private async emptyWindow(): Promise<void> {
    this.reader?.close();
    if (!this.pdfOnScreen && !this.pdf.isOpen()) return;
    this.pdfOnScreen = false;
    this.pdf.clear();
    await this.pdf.close();
  }

  private read(file: string, book: Book, place: Place | null): Promise<void> {
    return this.readers.readerFor(book).open(file, book, place);
  }
}
