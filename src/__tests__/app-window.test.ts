// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LogicalSize, PhysicalPosition, PhysicalSize } from "@tauri-apps/api/dpi";
import { AppWindow, type CloseRequest, type SystemMonitor, type SystemWindow } from "../app-window";
import type { CloseChoice } from "../close-choice";

const FRAME = { width: 16, height: 39 };

const SCREEN: SystemMonitor = {
  scaleFactor: 1,
  position: { x: 0, y: 0 },
  size: { width: 1920, height: 1080 },
  workArea: { position: { x: 0, y: 0 }, size: { width: 1920, height: 1040 } },
};

function setPageSize(width: number, height: number): void {
  vi.stubGlobal("innerWidth", width);
  vi.stubGlobal("innerHeight", height);
}

class FakeWindow implements SystemWindow {
  maximized = false;
  full = false;
  coversTheMonitor = true;
  position = { x: 400, y: 100 };
  outer = { width: 1000 + FRAME.width, height: 800 + FRAME.height };
  pageFollowsAfter = 0;
  closeHandler: ((event: CloseRequest) => void | Promise<void>) | null = null;
  failListening = false;
  registrations = 0;

  constructor(private readonly log: string[], private readonly monitor: () => SystemMonitor | null) {}

  async isMaximized() { return this.maximized; }
  async maximize() { this.log.push("maximize"); this.maximized = true; }
  async unmaximize() { this.log.push("unmaximize"); this.maximized = false; }
  async isFullscreen() { return this.full; }
  async setFullscreen(on: boolean) {
    this.log.push(`full screen ${on ? "on" : "off"}`);
    this.full = on;
    const monitor = this.monitor();
    if (on && this.coversTheMonitor && monitor) {
      this.position = { ...monitor.position };
      this.outer = { ...monitor.size };
    }
  }
  async outerPosition() { return this.position; }
  async outerSize() { return this.outer; }
  async innerSize() { return { width: this.outer.width - FRAME.width, height: this.outer.height - FRAME.height }; }
  async setSize(size: LogicalSize | PhysicalSize) {
    this.log.push(`size ${size.type} ${size.width}x${size.height}`);
    const { width, height } = size;
    if (size.type === "Physical") { this.outer = { width, height }; return; }
    const sf = this.monitor()?.scaleFactor ?? 1;
    this.outer = { width: Math.round(width * sf) + FRAME.width, height: Math.round(height * sf) + FRAME.height };
    if (this.pageFollowsAfter > 0) setTimeout(() => setPageSize(width, height), this.pageFollowsAfter);
    else setPageSize(width, height);
  }
  async setPosition(position: PhysicalPosition) {
    this.log.push(`position ${position.x},${position.y}`);
    this.position = { x: position.x, y: position.y };
  }
  async setFocus() { this.log.push("focus"); }
  async onCloseRequested(handler: (event: CloseRequest) => void | Promise<void>) {
    this.registrations++;
    if (this.failListening) throw new Error("no event system");
    this.closeHandler = handler;
    return () => { this.log.push("unlisten"); this.closeHandler = null; };
  }
  async destroy() { this.log.push("destroy"); }

  requestClose(): { prevented: () => boolean; done: Promise<void> } {
    if (!this.closeHandler) throw new Error("nobody listens to the close request");
    let prevented = false;
    const done = Promise.resolve(this.closeHandler({ preventDefault: () => { prevented = true; } }));
    return { prevented: () => prevented, done };
  }
}

function setup() {
  const log: string[] = [];
  const state = {
    monitor: SCREEN as SystemMonitor | null,
    opening: { size: { width: 1000, height: 760 }, panelWidth: 200 } as { size: { width: number; height: number }; panelWidth: number } | null,
    room: { width: 1000, height: 1000 },
    zoom: 50,
    answer: "app" as CloseChoice,
    stopAudio: true,
    settles: async () => true,
    forgets: async () => {},
    resizeBorder: async () => {},
  };
  const system = new FakeWindow(log, () => state.monitor);
  const docs = {
    count: 1,
    active: {} as object | null,
    place: null as object | null,
    anyDirty: false,
    settleAll: () => { log.push("settle documents"); return state.settles(); },
  };
  const activeDoc = {
    isSettlingUnsaved: false,
    setDirty: (dirty: boolean) => { log.push(`dirty ${dirty}`); },
    forgetRecovery: () => { log.push("forget recovery"); return state.forgets(); },
  };
  const audio = { busy: false };
  const owner = new AppWindow({
    system,
    currentMonitor: async () => state.monitor,
    setResizeBorder: (visible) => { log.push(`border ${visible ? "on" : "off"}`); return state.resizeBorder(); },
    openingScreen: () => state.opening,
    view: {
      page: () => ({ width: 595, height: 842 }),
      viewer: () => ({ width: 868, height: 752 }),
      scrollbars: () => ({ width: 14, height: 0 }),
      room: () => state.room,
      preferredZoom: () => state.zoom,
    },
    docs,
    activeDoc,
    audio,
    askWhatToClose: async () => { log.push("ask what to close"); return state.answer; },
    askToStopAudio: async () => { log.push("ask to stop audio"); return state.stopAudio; },
    closeActiveTab: async () => { log.push("close tab"); },
  });
  return { owner, system, log, state, docs, activeDoc, audio };
}

async function finish<T>(work: Promise<T>): Promise<T> {
  await vi.runAllTimersAsync();
  return work;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("__TAURI_INTERNALS__", {});
  setPageSize(1000, 800);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.className = "";
});

describe("fitting the window to the opening screen", () => {
  it("keeps the centre of the window in place", async () => {
    const { owner, log } = setup();
    await finish(owner.fitToOpeningScreen());
    expect(log).toEqual(["size Logical 834x936", "position 483,32"]);
  });

  it("counts in the pixels of a screen with a scale", async () => {
    const { owner, system, state, log } = setup();
    state.monitor = {
      scaleFactor: 1.5,
      position: { x: 0, y: 0 },
      size: { width: 2880, height: 1620 },
      workArea: { position: { x: 0, y: 0 }, size: { width: 2880, height: 1560 } },
    };
    system.position = { x: 600, y: 150 };
    system.outer = { width: 1500 + FRAME.width, height: 1200 + FRAME.height };
    await finish(owner.fitToOpeningScreen());
    expect(log).toEqual(["size Logical 834x936", "position 725,48"]);
  });

  it("keeps the window on the screen", async () => {
    const { owner, system, log } = setup();
    system.position = { x: 1500, y: 300 };
    await finish(owner.fitToOpeningScreen());
    expect(log).toEqual(["size Logical 834x936", "position 1070,65"]);
  });

  it("leaves a window that already has the right size", async () => {
    const { owner, state, log } = setup();
    setPageSize(834, 936);
    state.opening = { size: { width: 834, height: 896 }, panelWidth: 200 };
    await finish(owner.fitToOpeningScreen());
    expect(log).toEqual([]);
  });

  it("leaves a maximized window", async () => {
    const { owner, system, log } = setup();
    system.maximized = true;
    await finish(owner.fitToOpeningScreen());
    expect(log).toEqual([]);
  });

  it("leaves a window in full screen", async () => {
    const { owner, log } = setup();
    await finish(owner.toggleFullscreen(true));
    log.length = 0;
    await finish(owner.fitToOpeningScreen());
    expect(log).toEqual([]);
  });

  it("does nothing without a monitor or an opening screen", async () => {
    const { owner, state, log } = setup();
    state.opening = null;
    await finish(owner.fitToOpeningScreen());
    state.opening = { size: { width: 1000, height: 760 }, panelWidth: 200 };
    state.monitor = null;
    await finish(owner.fitToOpeningScreen());
    expect(log).toEqual([]);
  });

  it("goes on when the system refuses the new size", async () => {
    const { owner, system } = setup();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(system, "setSize").mockRejectedValue(new Error("refused"));
    await finish(owner.fitToOpeningScreen());
    expect(warn).toHaveBeenCalledOnce();
  });
});

describe("fitting the window to a document", () => {
  function setupDocument() {
    const all = setup();
    setPageSize(1100, 840);
    all.system.outer = { width: 1100 + FRAME.width, height: 840 + FRAME.height };
    return all;
  }

  it("resizes around the centre and keeps the zoom from Settings", async () => {
    const { owner, log } = setupDocument();
    expect(await finish(owner.fitToDocument())).toBe(true);
    expect(log).toEqual(["size Logical 720x690", "position 590,175"]);
  });

  it("asks for the whole page when the zoom from Settings does not fit", async () => {
    const { owner, state } = setupDocument();
    state.room = { width: 400, height: 400 };
    expect(await finish(owner.fitToDocument())).toBe(false);
  });

  it("waits until the page has its new size", async () => {
    const { owner, system } = setupDocument();
    system.pageFollowsAfter = 100;
    let finished = false;
    const fit = owner.fitToDocument().then((fits) => { finished = true; return fits; });
    await vi.advanceTimersByTimeAsync(90);
    expect(finished).toBe(false);
    expect(await finish(fit)).toBe(true);
  });

  it("stops waiting for a page that never gets its new size", async () => {
    const { owner, system } = setupDocument();
    system.pageFollowsAfter = 60_000;
    let finished = false;
    void owner.fitToDocument().then(() => { finished = true; });
    await vi.advanceTimersByTimeAsync(400);
    expect(finished).toBe(false);
    await vi.advanceTimersByTimeAsync(200);
    expect(finished).toBe(true);
  });

  it("leaves a maximized window and only checks the zoom", async () => {
    const { owner, system, state, log } = setupDocument();
    system.maximized = true;
    expect(await finish(owner.fitToDocument())).toBe(true);
    state.room = { width: 400, height: 400 };
    expect(await finish(owner.fitToDocument())).toBe(false);
    state.zoom = NaN;
    expect(await finish(owner.fitToDocument())).toBe(true);
    expect(log).toEqual([]);
  });

  it("leaves a window in full screen", async () => {
    const { owner, log } = setupDocument();
    await finish(owner.toggleFullscreen(true));
    log.length = 0;
    expect(await finish(owner.fitToDocument())).toBe(true);
    expect(log).toEqual([]);
  });

  it("leaves a window that holds several tabs", async () => {
    const { owner, docs, log } = setupDocument();
    docs.count = 2;
    expect(await finish(owner.fitToDocument())).toBe(true);
    expect(log).toEqual([]);
  });

  it("leaves a window that shows a workspace", async () => {
    const { owner, docs, log } = setupDocument();
    docs.place = {};
    expect(await finish(owner.fitToDocument())).toBe(true);
    expect(log).toEqual([]);
  });

  it("checks the zoom when the system refuses the new size", async () => {
    const { owner, system } = setupDocument();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(system, "setSize").mockRejectedValue(new Error("refused"));
    expect(await finish(owner.fitToDocument())).toBe(true);
    expect(warn).toHaveBeenCalledOnce();
  });
});

describe("full screen", () => {
  it("only asks the system when its full screen covers the monitor", async () => {
    const { owner, log } = setup();
    await finish(owner.toggleFullscreen());
    expect(owner.fullscreen).toBe(true);
    expect(document.body.classList.contains("fullscreen")).toBe(true);
    expect(log).toEqual(["border off", "full screen on"]);

    log.length = 0;
    await finish(owner.toggleFullscreen());
    expect(owner.fullscreen).toBe(false);
    expect(document.body.classList.contains("fullscreen")).toBe(false);
    expect(log).toEqual(["full screen off", "border on"]);
  });

  it("covers the monitor itself when the system does not, then gives the earlier place back", async () => {
    const { owner, system, log } = setup();
    system.coversTheMonitor = false;
    await finish(owner.toggleFullscreen(true));
    expect(log).toEqual(["border off", "full screen on", "position 0,0", "size Physical 1920x1080", "focus"]);

    log.length = 0;
    await finish(owner.toggleFullscreen(false));
    expect(log).toEqual(["full screen off", "size Physical 1016x839", "position 400,100", "border on"]);
  });

  it("covers the second monitor at its own place", async () => {
    const { owner, system, state, log } = setup();
    state.monitor = { ...SCREEN, position: { x: 1920, y: 0 } };
    system.position = { x: 2300, y: 100 };
    await finish(owner.toggleFullscreen(true));
    expect(log).toEqual(["border off", "full screen on"]);

    await finish(owner.toggleFullscreen(false));
    system.position = { x: 2300, y: 100 };
    system.outer = { width: 1016, height: 839 };
    system.coversTheMonitor = false;
    log.length = 0;
    await finish(owner.toggleFullscreen(true));
    expect(log).toEqual(["border off", "full screen on", "position 1920,0", "size Physical 1920x1080", "focus"]);
  });

  it("covers the monitor itself when the system says it is not in full screen", async () => {
    const { owner, system, log } = setup();
    vi.spyOn(system, "isFullscreen").mockResolvedValue(false);
    await finish(owner.toggleFullscreen(true));
    expect(log).toEqual(["border off", "full screen on", "position 0,0", "size Physical 1920x1080", "focus"]);
  });

  it("gives the system 150 ms before the check", async () => {
    const { owner, system, log } = setup();
    system.coversTheMonitor = false;
    const on = owner.toggleFullscreen(true);
    await vi.advanceTimersByTimeAsync(149);
    expect(log).toEqual(["border off", "full screen on"]);
    await vi.advanceTimersByTimeAsync(1);
    await on;
    expect(log.at(-1)).toBe("focus");
  });

  it("takes a maximized window out of this state first, and puts it back", async () => {
    const { owner, system, log } = setup();
    system.maximized = true;
    await finish(owner.toggleFullscreen(true));
    expect(log).toEqual(["unmaximize", "border off", "full screen on"]);

    log.length = 0;
    await finish(owner.toggleFullscreen(false));
    expect(log).toEqual(["full screen off", "maximize", "border on"]);
  });

  it("works without the resize border", async () => {
    const { owner, state, log } = setup();
    state.resizeBorder = async () => { throw new Error("not on this system"); };
    await finish(owner.toggleFullscreen(true));
    await finish(owner.toggleFullscreen(false));
    expect(log).toEqual(["border off", "full screen on", "full screen off", "border on"]);
  });

  it("keeps its state when the system refuses", async () => {
    const { owner, system } = setup();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(system, "setFullscreen").mockRejectedValue(new Error("refused"));
    await finish(owner.toggleFullscreen(true));
    expect(owner.fullscreen).toBe(true);
    expect(warn).toHaveBeenCalledOnce();
  });
});

describe("closing the window", () => {
  async function setupClose() {
    const all = setup();
    await all.owner.guardClose();
    return all;
  }

  it("drops the recovery copies, then goes, without changes", async () => {
    const { system, log } = await setupClose();
    const request = system.requestClose();
    expect(request.prevented()).toBe(true);
    await request.done;
    expect(log).toEqual(["forget recovery", "destroy"]);
  });

  it("waits until the recovery copies are gone", async () => {
    const { system, state, log } = await setupClose();
    let forgotten: () => void = () => {};
    state.forgets = () => new Promise<void>((resolve) => { forgotten = resolve; });
    const { done } = system.requestClose();
    await vi.advanceTimersByTimeAsync(1000);
    expect(log).toEqual(["forget recovery"]);
    forgotten();
    await done;
    expect(log).toEqual(["forget recovery", "destroy"]);
  });

  it("goes after the changes are settled", async () => {
    const { system, docs, log } = await setupClose();
    docs.anyDirty = true;
    await system.requestClose().done;
    expect(log).toEqual(["settle documents", "dirty false", "forget recovery", "destroy"]);
  });

  it("stays when the person cancels the save, and can be asked again", async () => {
    const { system, docs, state, log } = await setupClose();
    docs.anyDirty = true;
    state.settles = async () => false;
    const request = system.requestClose();
    await request.done;
    expect(request.prevented()).toBe(true);
    expect(log).toEqual(["settle documents"]);

    log.length = 0;
    state.settles = async () => true;
    await system.requestClose().done;
    expect(log).toEqual(["settle documents", "dirty false", "forget recovery", "destroy"]);
  });

  it("can be asked again after a save that failed", async () => {
    const { system, docs, state, log } = await setupClose();
    docs.anyDirty = true;
    state.settles = async () => { throw new Error("disk full"); };
    await expect(system.requestClose().done).rejects.toThrow("disk full");
    expect(log).toEqual(["settle documents"]);

    log.length = 0;
    state.settles = async () => true;
    await system.requestClose().done;
    expect(log.at(-1)).toBe("destroy");
  });

  it("asks what to close when it holds several tabs", async () => {
    const { system, docs, state, log } = await setupClose();
    docs.count = 2;
    state.answer = "cancel";
    await system.requestClose().done;
    expect(log).toEqual(["ask what to close"]);

    log.length = 0;
    state.answer = "tab";
    await system.requestClose().done;
    expect(log).toEqual(["ask what to close", "close tab"]);

    log.length = 0;
    state.answer = "app";
    await system.requestClose().done;
    expect(log).toEqual(["ask what to close", "forget recovery", "destroy"]);
  });

  it("does not ask what to close on the home page without a file", async () => {
    const { system, docs, log } = await setupClose();
    docs.count = 2;
    docs.active = null;
    await system.requestClose().done;
    expect(log).toEqual(["forget recovery", "destroy"]);
  });

  it("asks before it stops an MP3 export", async () => {
    const { system, docs, audio, state, log } = await setupClose();
    audio.busy = true;
    docs.anyDirty = true;
    state.stopAudio = false;
    await system.requestClose().done;
    expect(log).toEqual(["ask to stop audio"]);

    log.length = 0;
    state.stopAudio = true;
    await system.requestClose().done;
    expect(log).toEqual(["ask to stop audio", "settle documents", "dirty false", "forget recovery", "destroy"]);
  });

  it("answers only the first of two close requests", async () => {
    const { system, docs, state, log } = await setupClose();
    docs.anyDirty = true;
    let settled: (ok: boolean) => void = () => {};
    state.settles = () => new Promise<boolean>((resolve) => { settled = resolve; });
    const first = system.requestClose();
    const second = system.requestClose();
    await second.done;
    expect(second.prevented()).toBe(true);
    expect(log).toEqual(["settle documents"]);
    settled(true);
    await first.done;
    expect(log).toEqual(["settle documents", "dirty false", "forget recovery", "destroy"]);
  });

  it("stays while a document already asks about its changes", async () => {
    const { system, activeDoc, log } = await setupClose();
    activeDoc.isSettlingUnsaved = true;
    const request = system.requestClose();
    await request.done;
    expect(request.prevented()).toBe(true);
    expect(log).toEqual([]);
  });

  it("listens to the close request one time", async () => {
    const { owner, system } = setup();
    await Promise.all([owner.guardClose(), owner.guardClose()]);
    await owner.guardClose();
    expect(system.registrations).toBe(1);
  });

  it("tries again after it could not listen", async () => {
    const { owner, system } = setup();
    system.failListening = true;
    await expect(owner.guardClose()).rejects.toThrow("no event system");
    system.failListening = false;
    await owner.guardClose();
    expect(system.closeHandler).not.toBeNull();
  });

  it("leaves without a question after its last tab moved to another window", async () => {
    const { owner, docs, log } = await setupClose();
    docs.anyDirty = true;
    await owner.leaveWithoutAsking();
    expect(log).toEqual(["unlisten", "forget recovery", "destroy"]);
  });
});
