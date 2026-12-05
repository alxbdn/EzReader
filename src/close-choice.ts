import { choiceDialog } from "./confirm-dialog";
import { getTranslations } from "./i18n";

export type CloseChoice = "tab" | "app" | "cancel";

export function hasSeveralTabs(count: number): boolean {
  return count > 1;
}

export async function askWhatToClose(language: string): Promise<CloseChoice> {
  const t = getTranslations(language);
  return choiceDialog<CloseChoice>({
    title: t.closeWindowTitle ?? "Close EzReader",
    text: t.closeWindowText ?? "This window has several tabs open. Close only the current tab, or the whole application?",
    choices: [
      { label: t.closeCurrentTab ?? "Close this tab", value: "tab" },
      { label: t.closeWholeApp ?? "Close the application", value: "app", primary: true },
      { label: t.msgCancel ?? "Cancel", value: "cancel" },
    ],
    focus: 1,
    cancel: "cancel",
  });
}
