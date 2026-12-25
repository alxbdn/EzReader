export interface Choice<T> {
  label: string;
  value: T;
  primary?: boolean;
  hint?: string;
  picture?: string;
}

function pictureCard(card: HTMLButtonElement, c: Choice<unknown>): void {
  card.className = "ez-card choice-card";
  card.innerHTML = c.picture ?? "";
  const label = document.createElement("span");
  label.className = "ez-card-label";
  label.textContent = c.label;
  const hint = document.createElement("span");
  hint.className = "ez-card-sub";
  hint.textContent = c.hint ?? "";
  card.append(label, hint);
}

export function choiceDialog<T>(opts: { title: string; text: string | Node; choices: Choice<T>[]; note?: string; focus: number; cancel: T }): Promise<T> {
  const pictures = opts.choices.some((c) => c.picture);
  return new Promise((resolve) => {
    const backdrop = document.createElement("div");
    backdrop.className = "modal-backdrop confirm-dialog";
    backdrop.setAttribute("role", "alertdialog");
    backdrop.setAttribute("aria-modal", "true");

    const box = document.createElement("div");
    box.className = pictures ? "modal-box confirm-box choice-box" : "modal-box confirm-box";
    const header = document.createElement("div");
    header.className = "modal-header";
    const title = document.createElement("span");
    title.textContent = opts.title;
    header.append(title);
    const text = document.createElement("p");
    text.className = "confirm-text";
    text.append(opts.text);
    const footer = document.createElement("div");
    footer.className = pictures ? "choice-cards" : "modal-footer";
    const buttons = opts.choices.map((c) => {
      const b = document.createElement("button");
      if (pictures) {
        pictureCard(b, c);
      } else {
        b.className = c.primary ? "btn btn-primary" : "btn";
        b.textContent = c.label;
      }
      b.addEventListener("click", () => done(c.value));
      return b;
    });
    footer.append(...buttons);
    box.append(header, text, footer);
    if (opts.note) {
      const note = document.createElement("p");
      note.className = "choice-note";
      note.textContent = opts.note;
      box.append(note);
    }
    backdrop.append(box);

    const previous = document.activeElement as HTMLElement | null;
    const done = (answer: T): void => {
      document.removeEventListener("keydown", onKey, true);
      backdrop.remove();
      previous?.focus?.();
      resolve(answer);
    };
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); done(opts.cancel); return; }
      if (e.key === "Tab") {
        e.preventDefault();
        const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
        const n = buttons.length;
        buttons[((i < 0 ? opts.focus : i + (e.shiftKey ? -1 : 1)) + n) % n].focus();
        return;
      }
      if (pictures && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
        e.preventDefault();
        e.stopPropagation();
        const next = e.key === "ArrowRight" ? 1 : -1;
        const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
        buttons[Math.min(Math.max((i < 0 ? opts.focus : i) + next, 0), buttons.length - 1)].focus();
        return;
      }
      if (e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
        done(opts.choices[i < 0 ? opts.focus : i].value);
        return;
      }
      e.stopPropagation();
    };
    document.addEventListener("keydown", onKey, true);
    document.body.append(backdrop);
    buttons[opts.focus].focus();
  });
}

export function confirmDialog(opts: { title: string; text: string; yes: string; no: string }): Promise<boolean> {
  return choiceDialog({
    title: opts.title,
    text: opts.text,
    choices: [{ label: opts.yes, value: true }, { label: opts.no, value: false, primary: true }],
    focus: 1,
    cancel: false,
  });
}

export type SaveAnswer = "save" | "discard" | "cancel";

export function saveChangesDialog(opts: { title: string; text: string; yes: string; no: string; cancel: string }): Promise<SaveAnswer> {
  return choiceDialog<SaveAnswer>({
    title: opts.title,
    text: opts.text,
    choices: [
      { label: opts.yes, value: "save", primary: true },
      { label: opts.no, value: "discard" },
      { label: opts.cancel, value: "cancel" },
    ],
    focus: 0,
    cancel: "cancel",
  });
}
