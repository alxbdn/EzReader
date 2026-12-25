import { choiceDialog } from "./confirm-dialog";
import { fmt, getTranslations } from "./i18n";
import type { RecoveredDocument } from "./recovery";
import type { LeftBehind } from "./tauri-bridge";

export interface RecoveryOfferDeps {
  list(): Promise<LeftBehind[]>;
  restore(id: string): Promise<RecoveredDocument>;
  discard(id: string): Promise<void>;
  open(copy: RecoveredDocument): Promise<boolean>;
  failed(err: unknown): void;
}

export async function offerRecovery(language: string, d: RecoveryOfferDeps): Promise<void> {
  const copies = await d.list();
  if (copies.length === 0) return;
  const t = getTranslations(language);
  const names = copies.map((c) => c.name).join(", ");
  const answer = await choiceDialog<"restore" | "discard" | "later">({
    title: t.recoverTitle ?? "Restore unsaved changes?",
    text: fmt(t.recoverText ?? "EzReader closed before you saved your changes: {names}", { names }),
    choices: [
      { label: t.recoverRestore ?? "Restore", value: "restore", primary: true },
      { label: t.recoverDiscard ?? "Discard", value: "discard" },
    ],
    focus: 0,
    cancel: "later",
  });
  if (answer === "later") return;
  for (const { id } of copies) {
    try {
      if (answer === "discard" || await d.open(await d.restore(id))) await d.discard(id);
    } catch (err) {
      d.failed(err);
    }
  }
}
