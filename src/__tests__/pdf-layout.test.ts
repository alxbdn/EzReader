// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import type { PDFDocumentProxy, PDFPageProxy, PageViewport } from "pdfjs-dist";
import {
  calculateColumnCount,
  buildRows,
  focusedPageAt,
  resolveDestination,
  toViewportRect,
  PdfPageView,
  PdfViewer,
  type DestinationDoc,
  type LinkNavigationHandler,
} from "../pdf-viewer";
import { ToolSelection } from "../annotation-editor";
import { AnnotationSession } from "../annotation-session";

describe("calculateColumnCount", () => {
  it("returns 1 when only one page fits (800px container, 600px page)", () => {
    expect(calculateColumnCount(800, 600, 12)).toBe(1);
  });

  it("returns 2 when two pages fit (1300px container, 600px page)", () => {
    expect(calculateColumnCount(1300, 600, 12)).toBe(2);
  });

  it("returns 3 when three pages fit (1900px container, 600px page)", () => {
    expect(calculateColumnCount(1900, 600, 12)).toBe(3);
  });

  it("caps at 3 even when more pages could fit (3000px container)", () => {
    expect(calculateColumnCount(3000, 600, 12)).toBe(3);
  });

  it("returns 1 as minimum when container is smaller than page (400px container)", () => {
    expect(calculateColumnCount(400, 600, 12)).toBe(1);
  });

  it("returns 1 when container equals page width plus gap minus 1", () => {
    expect(calculateColumnCount(611, 600, 12)).toBe(1);
  });

  it("returns 2 when container exactly fits two pages with one gap", () => {
    expect(calculateColumnCount(1212, 600, 12)).toBe(2);
  });
});

describe("buildRows", () => {
  it("groups 5 pages into pairs with a trailing single page", () => {
    expect(buildRows(5, 2)).toEqual([[1, 2], [3, 4], [5]]);
  });

  it("groups 6 pages into triplets evenly", () => {
    expect(buildRows(6, 3)).toEqual([[1, 2, 3], [4, 5, 6]]);
  });

  it("handles single page with 2-column layout", () => {
    expect(buildRows(1, 2)).toEqual([[1]]);
  });

  it("stacks 4 pages in a single column", () => {
    expect(buildRows(4, 1)).toEqual([[1], [2], [3], [4]]);
  });

  it("handles 0 pages", () => {
    expect(buildRows(0, 2)).toEqual([]);
  });

  it("handles exactly matching page count for column count (4 pages, 2 columns)", () => {
    expect(buildRows(4, 2)).toEqual([[1, 2], [3, 4]]);
  });

  it("places page 1 alone as cover and pairs even-left [2, 3], [4, 5] when evenSpread is true", () => {
    expect(buildRows(5, 2, true)).toEqual([[1], [2, 3], [4, 5]]);
    expect(buildRows(4, 2, true)).toEqual([[1], [2, 3], [4]]);
    expect(buildRows(1, 2, true)).toEqual([[1]]);
    expect(buildRows(0, 2, true)).toEqual([]);
  });
});

describe("focusedPageAt", () => {
  const pages = [{ start: 20, size: 400 }, { start: 440, size: 400 }, { start: 860, size: 400 }];
  it("picks the page nearest a third of the way down", () => {
    expect(focusedPageAt(0, 1000, 280, pages)).toBe(1);
    expect(focusedPageAt(200, 1000, 280, pages)).toBe(2);
  });
  it("is the last page once scrolled to the very end", () => {
    expect(focusedPageAt(280, 1000, 280, pages)).toBe(3);
  });
  it("stays on page 1 when nothing scrolls", () => {
    expect(focusedPageAt(0, 1000, 0, pages)).toBe(1);
  });
  it("is the first page at the very top, even when several small pages are in view", () => {
    const small = [{ start: 20, size: 180 }, { start: 220, size: 180 }, { start: 420, size: 180 }];
    expect(focusedPageAt(0, 900, 0, small)).toBe(1);
    expect(focusedPageAt(0, 500, 120, small)).toBe(1);
    expect(focusedPageAt(120, 500, 120, small)).toBe(3);
  });
  it("is the first page when its top is at the top of the view, even beside a smaller page", () => {
    const pair = [{ start: 20, size: 400 }, { start: 20, size: 300 }, { start: 440, size: 400 }];
    expect(focusedPageAt(20, 330, 500, pair)).toBe(1);
  });
});

describe("resolveDestination", () => {
  it("resolves a named string destination via getDestination and getPageIndex", async () => {
    const ref3 = { num: 12, gen: 0 };
    const doc: DestinationDoc = {
      numPages: 10,
      getDestination: vi.fn(async (id) => (id === "chap2" ? [ref3, { name: "XYZ" }, 72, 640, null] : null)),
      getPageIndex: vi.fn(async (ref) => (ref === ref3 ? 4 : -1)),
    };

    const res = await resolveDestination(doc, "chap2");
    expect(res).toEqual({ page: 5, point: [72, 640] });
    expect(doc.getDestination).toHaveBeenCalledWith("chap2");
    expect(doc.getPageIndex).toHaveBeenCalledWith(ref3);
  });

  it("resolves explicit arrays with integer indices and FitH / FitR / Fit modes", async () => {
    const ref2 = { num: 8, gen: 0 };
    const doc: DestinationDoc = {
      numPages: 8,
      getDestination: vi.fn(async () => null),
      getPageIndex: vi.fn(async (ref) => (ref === ref2 ? 1 : 0)),
    };

    expect(await resolveDestination(doc, [ref2, { name: "FitH" }, 510])).toEqual({
      page: 2,
      point: [0, 510],
    });
    expect(await resolveDestination(doc, [3, { name: "FitR" }, 50, 100, 400, 700])).toEqual({
      page: 4,
      point: [50, 700],
    });
    expect(await resolveDestination(doc, [ref2, { name: "Fit" }])).toEqual({
      page: 2,
      point: null,
    });
  });

  it("returns null for unknown, invalid, or out-of-bounds destinations", async () => {
    const doc: DestinationDoc = {
      numPages: 5,
      getDestination: vi.fn(async () => null),
      getPageIndex: vi.fn(async () => { throw new Error("missing ref"); }),
    };

    expect(await resolveDestination(doc, "missing")).toBeNull();
    expect(await resolveDestination(doc, [{ num: 99, gen: 0 }, { name: "Fit" }])).toBeNull();
    expect(await resolveDestination(doc, [5, { name: "Fit" }])).toBeNull();
    expect(await resolveDestination(doc, [-1, { name: "Fit" }])).toBeNull();
    expect(await resolveDestination(doc, null)).toBeNull();
  });
});

describe("page size after a zoom", () => {
  it("stays the same when an old render ends after a render at another zoom has begun", async () => {
    const viewer = new PdfViewer(document.createElement("div"));
    const a4 = { width: 595, height: 842 };
    const view = { pageNum: 1, rendering: false, rendered: false, viewport: { ...a4, scale: 1 }, render: async () => {
      view.viewport = { width: a4.width * 0.5, height: a4.height * 0.5, scale: 0.5 };
    } };
    const inner = viewer as unknown as { pdfDoc: object; _scale: number; _renderPage(v: unknown): Promise<void> };
    inner.pdfDoc = {};
    inner._scale = 1;
    viewer.pageDimensions = [a4];
    await inner._renderPage(view);
    expect(viewer.pageWidthPt).toBe(595);
    expect(viewer.pageHeightPt).toBe(842);
  });
});

describe("PdfPageView internal link layer", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = "";
  });

  function stubCanvas2d() {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(() => ({
      setTransform: () => {},
      clearRect: () => {},
      drawImage: () => {},
      measureText: (t: string) => ({ width: t.length * 8 }),
      font: "",
    }) as unknown as CanvasRenderingContext2D);
  }

  it("renders clickable anchors for internal TOC dests, named actions, hash URLs and quadPoints", async () => {
    stubCanvas2d();

    const annotations = [
      { subtype: "Link", dest: "section-1", rect: [50, 700, 300, 720] },
      { subtype: "Link", dest: [{ num: 7, gen: 0 }, { name: "XYZ" }, 0, 500, null], rect: [50, 670, 300, 690] },
      { subtype: "Link", action: "LastPage", rect: [50, 640, 150, 660] },
      { subtype: "Link", unsafeUrl: "#page=4", rect: [50, 610, 150, 630] },
      {
        subtype: "Link",
        dest: "multiline",
        rect: [50, 500, 400, 540],
        quadPoints: new Float32Array([
          50, 540, 250, 540, 50, 525, 250, 525,
          50, 520, 180, 520, 50, 505, 180, 505,
        ]),
      },
    ];

    const fakeViewport = {
      width: 600,
      height: 800,
      rotation: 0,
      scale: 1,
      convertToViewportRectangle: ([x1, y1, x2, y2]: number[]) => [x1, 800 - y2, x2, 800 - y1],
      convertToViewportPoint: (x: number, y: number) => [x, 800 - y],
      convertToPdfPoint: (x: number, y: number) => [x, 800 - y],
    } as unknown as PageViewport;

    const fakePage = {
      rotate: 0,
      getViewport: () => fakeViewport,
      render: () => ({ promise: Promise.resolve(), cancel: () => {} }),
      getTextContent: async () => ({ items: [], styles: {} }),
      getAnnotations: async () => annotations,
    } as unknown as PDFPageProxy;

    const fakeDoc = {
      getPage: async () => fakePage,
    } as unknown as PDFDocumentProxy;

    const handler: LinkNavigationHandler = {
      goToDestination: vi.fn(),
      executeNamedAction: vi.fn(),
      goToPage: vi.fn(),
    };

    const view = new PdfPageView(1, new ToolSelection(), new AnnotationSession());
    await view.render(fakeDoc, 1, new Map(), () => {}, handler);

    const links = Array.from(view.wrapper.querySelectorAll<HTMLAnchorElement>(".page-link-layer a"));
    expect(links).toHaveLength(6);
    expect(links.every((a) => a.dataset.internalLink === "true")).toBe(true);

    expect(links[4].style.width).toBe("200px");
    expect(links[5].style.width).toBe("130px");

    links[0].click();
    expect(handler.goToDestination).toHaveBeenCalledWith("section-1");

    links[1].click();
    expect(handler.goToDestination).toHaveBeenCalledWith([{ num: 7, gen: 0 }, { name: "XYZ" }, 0, 500, null]);

    links[2].click();
    expect(handler.executeNamedAction).toHaveBeenCalledWith("LastPage");

    links[3].click();
    expect(handler.goToPage).toHaveBeenCalledWith(4);

    links[5].click();
    expect(handler.goToDestination).toHaveBeenCalledWith("multiline");
  });

  it("tracks rendered scale/rotation, stretches canvas on zoom placeholder resize, and cancels obsolete renders", async () => {
    stubCanvas2d();

    const makeViewport = (scale: number, rotation: number) => ({
      width: 600 * scale,
      height: 800 * scale,
      rotation,
      scale,
      convertToViewportPoint: (x: number, y: number) => [x * scale, (800 - y) * scale],
      convertToPdfPoint: (x: number, y: number) => [x / scale, 800 - y / scale],
    }) as unknown as PageViewport;

    let cancelCalls = 0;
    let pendingResolve: (() => void) | null = null;
    const fakePage = {
      rotate: 0,
      getViewport: ({ scale, rotation }: { scale: number; rotation: number }) => makeViewport(scale, rotation),
      render: () => {
        if (pendingResolve) {
          const p = new Promise<void>((r) => { pendingResolve = r; });
          return { promise: p, cancel: () => { cancelCalls++; pendingResolve?.(); } };
        }
        return { promise: Promise.resolve(), cancel: () => { cancelCalls++; } };
      },
      getTextContent: async () => ({ items: [], styles: {} }),
      getAnnotations: async () => [],
      cleanup: () => {},
    } as unknown as PDFPageProxy;

    const fakeDoc = {
      getPage: async () => fakePage,
    } as unknown as PDFDocumentProxy;

    const view = new PdfPageView(1, new ToolSelection(), new AnnotationSession());
    expect(view.isRenderedAt(1, 1)).toBe(false);

    await view.render(fakeDoc, 1, new Map(), () => {});
    expect(view.isRenderedAt(1, 1)).toBe(true);
    expect(view.isRenderedAt(1.5, 1)).toBe(false);

    view.setPlaceholderSize(900, 1200, true);
    const canvas = view.wrapper.querySelector<HTMLCanvasElement>(".page-canvas")!;
    expect(view.hasPixels).toBe(true);
    expect(canvas.style.width).toBe("900px");
    expect(canvas.style.height).toBe("1200px");

    pendingResolve = () => {};
    const slowRender = view.render(fakeDoc, 1.5, new Map(), () => {});
    await Promise.resolve();
    view.cancelRender();
    expect(cancelCalls).toBe(1);
    expect(view.hasPixels).toBe(true);
    await slowRender;

    pendingResolve = null;
    await view.render(fakeDoc, 2, new Map(), () => {});
    expect(view.isRenderedAt(2, 1)).toBe(true);
    const nextCanvas = view.wrapper.querySelector<HTMLCanvasElement>(".page-canvas")!;
    expect(nextCanvas.width).toBe(1200);
    expect(nextCanvas.height).toBe(1600);
  });

  it("queries page annotations once for links and forms and skips layer queries if cleared while deferred", async () => {
    stubCanvas2d();

    const fakeViewport = {
      width: 600,
      height: 800,
      rotation: 0,
      scale: 1,
      convertToViewportPoint: (x: number, y: number) => [x, 800 - y],
      convertToPdfPoint: (x: number, y: number) => [x, 800 - y],
    } as unknown as PageViewport;

    let annotationCalls = 0;
    let textCalls = 0;
    const fakePage = {
      rotate: 0,
      getViewport: () => fakeViewport,
      render: () => ({ promise: Promise.resolve(), cancel: () => {} }),
      getTextContent: async () => {
        textCalls++;
        return { items: [], styles: {} };
      },
      getAnnotations: async () => {
        annotationCalls++;
        return [
          { subtype: "Link", dest: "intro", rect: [10, 700, 120, 720] },
          { subtype: "Widget", fieldType: "Tx", fieldName: "invoice", fieldValue: "42", rect: [10, 600, 120, 624] },
        ];
      },
      cleanup: () => {},
    } as unknown as PDFPageProxy;

    const fakeDoc = { getPage: async () => fakePage } as unknown as PDFDocumentProxy;

    const view = new PdfPageView(1, new ToolSelection(), new AnnotationSession());
    await view.render(fakeDoc, 1, new Map(), () => {}, { goToDestination: vi.fn() });
    expect(annotationCalls).toBe(1);
    expect(view.wrapper.querySelectorAll(".page-link-layer a")).toHaveLength(1);
    expect(view.wrapper.querySelector<HTMLInputElement>(".page-form-layer input")?.value).toBe("42");

    view.clear();
    let releaseGate!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseGate = resolve;
    });
    const deferred = view.render(
      fakeDoc,
      1,
      new Map(),
      () => {},
      undefined,
      undefined,
      () => gate,
    );
    await Promise.resolve();
    await Promise.resolve();
    expect(view.hasPixels).toBe(true);
    view.clear();
    releaseGate();
    await deferred;
    expect(textCalls).toBe(1);
    expect(annotationCalls).toBe(1);
  });
});

describe("toViewportRect", () => {
  it("maps both corners through the viewport, without normalising", () => {
    const viewport = { convertToViewportPoint: (x: number, y: number) => [2 * y, 2 * x] };
    expect(toViewportRect(viewport, [10, 20, 30, 40])).toEqual([40, 20, 80, 60]);
    expect(toViewportRect(viewport, new Float32Array([30, 40, 10, 20]))).toEqual([80, 60, 40, 20]);
  });
});
