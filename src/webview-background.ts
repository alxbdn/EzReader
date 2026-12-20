import { getCurrentWebview } from "@tauri-apps/api/webview";

export const VIEWER_BACKGROUND = { light: "#f4f4f5", dark: "#18181b" } as const;

export function syncWebviewBackground(theme: keyof typeof VIEWER_BACKGROUND): void {
  try {
    getCurrentWebview().setBackgroundColor(VIEWER_BACKGROUND[theme]).catch(() => {});
  } catch {
  }
}
