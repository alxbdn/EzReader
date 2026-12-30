const FRAME_MS = 1000 / 30;
const LONGEST_STEP_MS = 100;

export function mountWelcomeMotion(screen: HTMLElement): void {
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const cards = [...screen.querySelectorAll<HTMLElement>(".welcome-art")];
  const drawings = cards
    .map((card) => card.querySelector("svg"))
    .filter((svg): svg is SVGSVGElement => !!svg?.querySelector("animate"));
  let animations: Animation[] = [];
  let timer = 0;
  let last = 0;
  let time = 0;
  let away = false;

  const still = () => away || reduceMotion.matches || document.hidden || screen.classList.contains("hidden");

  function show(): void {
    for (const animation of animations) animation.currentTime = time;
    for (const drawing of drawings) drawing.setCurrentTime(time / 1000);
  }

  function tick(): void {
    const now = performance.now();
    time += Math.min(LONGEST_STEP_MS, now - last);
    last = now;
    show();
  }

  function update(): void {
    if (still()) {
      window.clearInterval(timer);
      timer = 0;
      return;
    }
    if (timer) return;
    animations = cards.flatMap((card) => card.getAnimations({ subtree: true }));
    last = performance.now();
    show();
    timer = window.setInterval(tick, FRAME_MS);
  }

  function setAway(next: boolean): void {
    away = next;
    update();
  }

  for (const drawing of drawings) drawing.pauseAnimations();
  window.addEventListener("blur", () => setAway(true));
  window.addEventListener("focus", () => setAway(false));
  screen.addEventListener("pointerenter", () => setAway(false));
  screen.addEventListener("pointerleave", () => setAway(!document.hasFocus()));
  document.addEventListener("visibilitychange", update);
  reduceMotion.addEventListener("change", update);
  new MutationObserver(update).observe(screen, { attributes: true, attributeFilter: ["class"] });
  update();
}
