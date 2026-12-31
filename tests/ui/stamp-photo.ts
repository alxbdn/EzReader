export function stampPhoto(): string {
  const canvas = (w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] => {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    return [c, c.getContext("2d")!];
  };
  const [photo, g] = canvas(1134, 2016);
  const block = (c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number, fill: string) => {
    c.fillStyle = fill;
    c.beginPath();
    c.roundRect(x, y, w, h, r);
    c.fill();
  };
  block(g, 0, 0, 1134, 2016, 0, "#d2d1cb");
  block(g, -30, -30, 610, 230, 30, "#26272a");
  block(g, 590, -30, 600, 160, 10, "#17181d");
  g.strokeStyle = "#161618";
  g.lineWidth = 30;
  for (let i = 0; i < 6; i++) {
    g.beginPath();
    g.ellipse(1000 + (i % 2) * 30, 200 + i * 42, 65, 35, -0.4, 0, 7);
    g.stroke();
  }
  g.fillStyle = "#1b1b1e";
  g.beginPath();
  g.moveTo(575, 1665);
  g.lineTo(1134, 1820);
  g.lineTo(1134, 2016);
  g.lineTo(450, 2016);
  g.fill();

  const [stamp, s] = canvas(765, 370);
  block(s, 0, 0, 765, 370, 55, "#b4b5b9");
  block(s, 30, 30, 705, 290, 30, "#1c1c1e");
  block(s, 50, 43, 665, 262, 20, "#eceae4");
  s.fillStyle = "#1a1a1c";
  s.textAlign = "center";
  const lines: [string, string, number][] = [
    ["bold 41px", "Atelier EXEMPLE Camille", 117],
    ["40px", "Rue des Essais, 12", 165],
    ["40px", "1000 Villeneuve", 211],
    ["40px", "Client 0-0000000-000", 258],
  ];
  for (const [font, text, y] of lines) {
    s.font = `${font} Arial, sans-serif`;
    s.fillText(text, 382, y);
  }
  g.translate(572, 832);
  g.rotate((9 * Math.PI) / 180);
  for (let y = 0; y < 370; y++) {
    const w = 765 * (0.9 + (0.1 * y) / 370);
    g.drawImage(stamp, 0, y, 765, 1, -w / 2, y - 185, w, 1.6);
  }
  return photo.toDataURL("image/jpeg", 0.95).split(",")[1]!;
}

export function answerWithStampPhoto(): void {
  const w = window as unknown as {
    stampPhoto: () => string;
    __TAURI_INTERNALS__: { invoke: (cmd: string, args?: unknown) => Promise<unknown> };
  };
  const base = w.__TAURI_INTERNALS__.invoke.bind(w.__TAURI_INTERNALS__);
  w.__TAURI_INTERNALS__.invoke = async (cmd, args) => {
    if (cmd === "open_stamp_dialog") return "/pics/desk.jpg";
    if (cmd === "load_picture") return { data: w.stampPhoto(), width: 1134, height: 2016 };
    return base(cmd, args);
  };
}

export const STAMP_PHOTO_SCRIPT = `window.stampPhoto = ${stampPhoto.toString()};(${answerWithStampPhoto.toString()})();`;
