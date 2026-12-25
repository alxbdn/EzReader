import type { BookmarkSnapshot } from "./bookmarks";
import type { Annotation } from "./models";

export interface RecoveryState {
  page: number;
  annotations: Annotation[];
  forms: [string, string][];
  bookmarks: BookmarkSnapshot;
  pendingName: string | null;
  suggestedPath: string | null;
}

export interface RecoveryCopy {
  key: string;
  base: string;
  name: string;
  savePath: string | null;
  state: RecoveryState;
}

export interface RecoveredDocument {
  filePath: string;
  name: string;
  savePath: string | null;
  sourceUnchanged: boolean;
  state: RecoveryState;
}

export interface RecoveryPort {
  saveRecovery(key: string, base: string | null, name: string, savePath: string | null, state: RecoveryState): Promise<void>;
  clearRecovery(key: string): Promise<void>;
}

export const RECOVERY_DELAY_MS = 2000;

export class RecoveryKeeper {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private queue: Promise<void> = Promise.resolve();
  private readonly bases = new Map<string, string>();

  constructor(
    private readonly port: RecoveryPort,
    private readonly capture: () => RecoveryCopy | "busy" | null,
  ) {}

  changed(): void {
    this.timer ??= setTimeout(() => {
      this.timer = null;
      this.write();
    }, RECOVERY_DELAY_MS);
  }

  flush(): Promise<void> {
    if (this.timer !== null) {
      this.stop();
      this.write();
    }
    return this.queue;
  }

  holds(key: string): boolean { return this.bases.has(key); }

  forget(key: string): void {
    this.stop();
    this.clear(key);
  }

  async forgetAll(): Promise<void> {
    this.stop();
    await this.queue;
    for (const key of [...this.bases.keys()]) this.clear(key);
    await this.queue;
  }

  private stop(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }

  private write(): void {
    const copy = this.capture();
    if (copy === "busy") { this.changed(); return; }
    if (!copy) return;
    const { key, base, name, savePath, state } = copy;
    this.enqueue(async () => {
      const known = this.bases.get(key) === base;
      this.bases.set(key, base);
      try {
        await this.port.saveRecovery(key, known ? null : base, name, savePath, state);
      } catch (err) {
        if (known) this.bases.set(key, "");
        else this.bases.delete(key);
        throw err;
      }
    });
  }

  private clear(key: string): void {
    this.enqueue(async () => {
      if (!this.bases.has(key)) return;
      await this.port.clearRecovery(key);
      this.bases.delete(key);
    });
  }

  private enqueue(step: () => Promise<void>): void {
    this.queue = this.queue.then(step).catch(() => {});
  }
}
