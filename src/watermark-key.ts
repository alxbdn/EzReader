const KEY_STORAGE = "ezreader.watermarkKey";

function toBase64(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes));
}

function fromBase64(text: string): Uint8Array | null {
  try {
    const bytes = Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
    return bytes.length === 32 ? bytes : null;
  } catch {
    return null;
  }
}

export function watermarkKey(storage: Pick<Storage, "getItem" | "setItem"> = localStorage): Uint8Array {
  let stored: string | null = null;
  try { stored = storage.getItem(KEY_STORAGE); } catch {}
  const existing = stored ? fromBase64(stored) : null;
  if (existing) return existing;
  const fresh = crypto.getRandomValues(new Uint8Array(32));
  try { storage.setItem(KEY_STORAGE, toBase64(fresh)); } catch {}
  return fresh;
}
