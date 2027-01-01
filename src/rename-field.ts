export interface RenameField {
  field: HTMLElement;
  input: HTMLInputElement;
}

export function buildRenameField(value: string, label: string, end: (commit: boolean, byKey: boolean) => void): RenameField {
  const field = document.createElement("label");
  field.className = "side-tab-field";
  const input = document.createElement("input");
  input.className = "side-tab-input";
  input.value = value;
  input.spellcheck = false;
  input.autocomplete = "off";
  input.setAttribute("aria-label", label);
  field.append(input);
  input.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key !== "Enter" && e.key !== "Escape") return;
    e.preventDefault();
    end(e.key === "Enter", true);
  });
  input.addEventListener("blur", () => end(true, false));
  for (const type of ["pointerdown", "dblclick", "click"] as const) field.addEventListener(type, (e) => e.stopPropagation());
  return { field, input };
}
