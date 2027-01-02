// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SpokenReaderDeps } from "../books";
import type { Translations } from "../i18n";
import type { Sentence } from "../read-aloud";
import { ReadingFrame, type FrameSpeech } from "../reading-frame";
import { SearchPill } from "../search-pill";

const SENTENCE: Sentence = { text: "One.", endsParagraph: true };

const speech = (): FrameSpeech => ({
  declaredLanguage: async () => "en",
  sample: async () => "",
  visible: async () => null,
  next: async () => null,
  previous: async () => null,
  show: () => {},
  showWord: () => {},
  at: (x) => (x < 100 ? SENTENCE : null),
});

const makeDeps = (search: SearchPill) => ({
  openUrl: vi.fn(),
  titleChanged: vi.fn(),
  closeRequested: vi.fn(),
  toolsChanged: vi.fn(),
  zoomChanged: vi.fn(),
  forwardKey: vi.fn(),
  notify: vi.fn(),
  search,
  voiceHost: {
    readAloudAvailable: async () => true,
    startVoice: async () => {},
    say: async () => {},
    cancelSpeech: async () => {},
    stopVoice: async () => {},
  },
}) satisfies SpokenReaderDeps;

const makeLayout = (room: () => HTMLElement) => ({
  controls: "button",
  title: () => "The harbour",
  room,
  speech: vi.fn(speech),
  canSearch: vi.fn(() => true),
  find: vi.fn((query: string) => (query === "tide" ? { index: 0, total: 3 } : { index: -1, total: 0 })),
  step: vi.fn((dir: 1 | -1) => ({ index: dir === 1 ? 1 : 2, total: 3 })),
  zoomStep: vi.fn(),
  fitPage: vi.fn(),
  goTo: vi.fn(),
  handleKey: vi.fn((e: KeyboardEvent, _inFrame: boolean) => e.key === "PageDown"),
  handleCtrlKey: vi.fn((key: string) => key === "b"),
  click: vi.fn(),
  wheel: vi.fn(),
  clear: vi.fn(),
});

describe("ReadingFrame", () => {
  let root: HTMLElement;
  let search: SearchPill;
  let deps: ReturnType<typeof makeDeps>;
  let layout: ReturnType<typeof makeLayout>;
  let frame: ReadingFrame;

  const keydown = (key: string, init: KeyboardEventInit = {}) => new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
  const press = (key: string, init: KeyboardEventInit = {}) => frame.handleKey(keydown(key, init));
  const load = async (html = "") => {
    const loading = frame.load(frame.open());
    frame.el.dispatchEvent(new Event("load"));
    const doc = (await loading)!;
    doc.body.innerHTML = html;
    return doc;
  };
  const click = (el: Element, clientX = 0) => {
    const e = new MouseEvent("click", { bubbles: true, cancelable: true, clientX });
    el.dispatchEvent(e);
    return e;
  };
  const input = () => search.el.querySelector<HTMLInputElement>(".search-pill-input")!;
  const status = () => search.el.querySelector<HTMLElement>(".search-pill-status")!;
  const enter = (init: KeyboardEventInit = {}) => input().dispatchEvent(keydown("Enter", init));
  const lookFor = (query: string) => {
    input().value = query;
    input().dispatchEvent(new Event("input"));
    enter();
  };

  beforeEach(() => {
    localStorage.clear();
    document.body.replaceChildren();
    root = document.createElement("div");
    search = new SearchPill();
    document.body.append(search.el, root);
    deps = makeDeps(search);
    layout = makeLayout(() => frame.el);
    frame = new ReadingFrame("book-frame", root, deps, layout);
    frame.mount(document.createElement("aside"), frame.el);
    search.onSearch((query) => frame.search(query));
    search.onStep((dir) => frame.searchStep(dir));
  });

  afterEach(() => { vi.restoreAllMocks(); });

  it("is hidden until it opens, and sends no address to other sites", () => {
    expect([root.hidden, frame.el.getAttribute("referrerpolicy")]).toEqual([true, "no-referrer"]);
    frame.open();
    expect(root.hidden).toBe(false);
    expect(deps.titleChanged).toHaveBeenLastCalledWith("The harbour");
  });

  describe("loading", () => {
    it("lets the last request win", async () => {
      const first = frame.load(frame.open());
      const second = frame.load(frame.begin());
      frame.el.dispatchEvent(new Event("load"));
      expect(await first).toBeNull();
      expect(await second).toBe(frame.document);
    });

    it("gives nothing when it closes before the end", async () => {
      const loading = frame.load(frame.open());
      frame.close();
      frame.el.dispatchEvent(new Event("load"));
      expect(await loading).toBeNull();
    });

    it("tells an older request that a newer one started", () => {
      const isLast = frame.open();
      expect(isLast()).toBe(true);
      frame.begin();
      expect(isLast()).toBe(false);
    });
  });

  describe("closing", () => {
    it("empties the frame and frees the pictures", async () => {
      const revoke = vi.fn();
      Object.assign(URL, { createObjectURL: () => "blob:picture", revokeObjectURL: revoke });
      await load("<p>Text</p>");
      const { urls } = frame;
      await urls.get("picture.png", async () => new Blob(["x"]));
      frame.close();
      expect([root.hidden, frame.el.hasAttribute("srcdoc"), frame.el.getAttribute("src")]).toEqual([true, false, "about:blank"]);
      expect(frame.urls).not.toBe(urls);
      expect(deps.titleChanged).toHaveBeenLastCalledWith(null);
      await vi.waitFor(() => expect(revoke).toHaveBeenCalledWith("blob:picture"));
    });

    it("clears the layout once and searches no more", async () => {
      await load();
      search.open();
      lookFor("tide");
      layout.find.mockClear();
      frame.close();
      frame.close();
      expect(layout.clear).toHaveBeenCalledTimes(1);
      expect(search.isOpen).toBe(false);
      expect(layout.find).not.toHaveBeenCalled();
      expect([press("w", { ctrlKey: true }), press("PageDown")]).toEqual([false, false]);
    });
  });

  describe("keys", () => {
    beforeEach(() => { frame.open(); });

    it.each([["+", 1], ["=", 1], ["-", -1], ["_", -1]])("zooms with Ctrl and %s", (key, dir) => {
      expect(press(key, { ctrlKey: true })).toBe(true);
      expect(press(key, { metaKey: true })).toBe(true);
      expect(layout.zoomStep.mock.calls).toEqual([[dir], [dir]]);
    });

    it("fits the page, searches and closes", () => {
      expect(press("0", { ctrlKey: true })).toBe(true);
      expect(layout.fitPage).toHaveBeenCalledTimes(1);
      expect(press("F", { ctrlKey: true })).toBe(true);
      expect(search.isOpen).toBe(true);
      expect(press("w", { ctrlKey: true, shiftKey: true })).toBe(false);
      expect(deps.closeRequested).not.toHaveBeenCalled();
      expect(press("w", { ctrlKey: true })).toBe(true);
      expect(deps.closeRequested).toHaveBeenCalledTimes(1);
    });

    it("takes Ctrl+F but opens no search where there is nothing to search", () => {
      layout.canSearch.mockReturnValue(false);
      expect(press("f", { ctrlKey: true })).toBe(true);
      expect(search.isOpen).toBe(false);
    });

    it("gives the other keys to the layout", () => {
      expect(press("b", { ctrlKey: true })).toBe(true);
      expect(press("j", { ctrlKey: true })).toBe(false);
      expect(layout.handleKey).not.toHaveBeenCalled();
      expect(press("PageDown")).toBe(true);
      expect(press("PageDown", { altKey: true })).toBe(false);
      expect(layout.handleKey.mock.calls.map(([e, inFrame]) => [e.key, inFrame])).toEqual([["PageDown", false]]);
    });

    it("keeps the keys that it uses and forwards the others to the window", async () => {
      const doc = await load("<p>Text</p>");
      const inside = (key: string, init: KeyboardEventInit = {}) => {
        const e = keydown(key, init);
        doc.body.dispatchEvent(e);
        return e.defaultPrevented;
      };
      expect([inside("PageDown"), inside("+", { ctrlKey: true })]).toEqual([true, true]);
      expect(layout.handleKey.mock.calls.map(([e, inFrame]) => [e.key, inFrame])).toEqual([["PageDown", true]]);
      expect(deps.forwardKey).not.toHaveBeenCalled();
      const left = [inside("o", { ctrlKey: true }), inside("Enter", { altKey: true }), inside("Escape"), inside("F5"), inside("F", { shiftKey: true }), inside("a")];
      expect(left).toEqual([false, false, false, false, false, false]);
      expect(deps.forwardKey.mock.calls.map(([e]) => (e as KeyboardEvent).key)).toEqual(["o", "Enter", "Escape", "F5"]);
    });

    it("leaves Space to a button of the page", async () => {
      const voice = vi.spyOn(frame.readAloud, "handleKey").mockReturnValue(true);
      const doc = await load("<button>Copy</button><p>Text</p>");
      doc.querySelector("button")!.dispatchEvent(keydown(" "));
      expect(voice).not.toHaveBeenCalled();
      doc.querySelector("p")!.dispatchEvent(keydown(" "));
      expect(voice).toHaveBeenCalledTimes(1);
    });
  });

  describe("clicks", () => {
    it("opens an outside link with openUrl only", async () => {
      const doc = await load('<a data-ez-external="https://example.org/"><b>Outside</b></a>');
      expect(click(doc.querySelector("b")!).defaultPrevented).toBe(true);
      expect(deps.openUrl.mock.calls).toEqual([["https://example.org/"]]);
      expect([layout.goTo, layout.click].map((fn) => fn.mock.calls.length)).toEqual([0, 0]);
    });

    it("follows a link inside the file, and stops a link without a target", async () => {
      const doc = await load('<a data-ez-target="text/two.xhtml#top">Two</a><a href="https://example.org/">Plain</a>');
      const [inside, plain] = Array.from(doc.querySelectorAll("a"));
      expect(click(inside!).defaultPrevented).toBe(true);
      expect(layout.goTo.mock.calls).toEqual([["text/two.xhtml", "top"]]);
      expect(click(plain!).defaultPrevented).toBe(true);
      expect(deps.openUrl).not.toHaveBeenCalled();
      expect(layout.goTo).toHaveBeenCalledTimes(1);
    });

    it("gives a click beside links and buttons to the layout", async () => {
      const doc = await load("<button>Copy</button><p>Text</p>");
      click(doc.querySelector("button")!);
      expect(layout.click).not.toHaveBeenCalled();
      click(doc.querySelector("p")!);
      expect(layout.click).toHaveBeenCalledTimes(1);
      doc.getSelection()!.selectAllChildren(doc.querySelector("p")!);
      click(doc.querySelector("p")!);
      expect(layout.click).toHaveBeenCalledTimes(1);
    });

    it("reads from the sentence under the pointer while the voice speaks", async () => {
      const doc = await load("<p>One.</p>");
      const readFrom = vi.spyOn(frame.readAloud.reading, "readFrom").mockImplementation(() => {});
      await frame.readAloud.toggle();
      expect(layout.speech).toHaveBeenCalledTimes(1);
      click(doc.querySelector("p")!);
      expect(readFrom).not.toHaveBeenCalled();
      vi.spyOn(frame.readAloud, "active", "get").mockReturnValue(true);
      click(doc.querySelector("p")!);
      expect(readFrom.mock.calls).toEqual([[SENTENCE]]);
      expect(layout.click).toHaveBeenCalledTimes(1);
      click(doc.querySelector("p")!, 500);
      expect(readFrom).toHaveBeenCalledTimes(1);
      expect(layout.click).toHaveBeenCalledTimes(2);
    });
  });

  it("zooms around the pointer with Ctrl and the wheel, and leaves the plain wheel to the layout", async () => {
    const doc = await load("<p>Text</p>");
    const wheel = (init: WheelEventInit) => {
      const e = new WheelEvent("wheel", { bubbles: true, cancelable: true, clientX: 30, clientY: 40, ...init });
      doc.body.dispatchEvent(e);
      return e.defaultPrevented;
    };
    expect([wheel({ ctrlKey: true, deltaY: -100 }), wheel({ ctrlKey: true, deltaY: 100 })]).toEqual([true, true]);
    expect(layout.zoomStep.mock.calls).toEqual([[1, { x: 30, y: 40 }], [-1, { x: 30, y: 40 }]]);
    expect(layout.wheel).not.toHaveBeenCalled();
    expect(wheel({ deltaY: 100 })).toBe(false);
    expect(layout.wheel).toHaveBeenCalledTimes(1);
  });

  it("counts the matches of a search", () => {
    lookFor("tide");
    expect(layout.find).not.toHaveBeenCalled();
    frame.open();
    lookFor("tide");
    expect(status().textContent).toBe("1 / 3");
    enter();
    expect(status().textContent).toBe("2 / 3");
    enter({ shiftKey: true });
    expect(status().textContent).toBe("3 / 3");
    lookFor("nowhere");
    expect([status().textContent, status().classList.contains("empty")]).toEqual(["No results", true]);
    frame.applyTranslations({ sbSearchNone: "Aucun résultat" } as Translations);
    lookFor("nothing");
    expect(status().textContent).toBe("Aucun résultat");
    lookFor("");
    expect([status().textContent, status().classList.contains("empty")]).toEqual(["", false]);
  });
});
