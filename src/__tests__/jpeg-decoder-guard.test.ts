import { describe, expect, it } from "vitest";
import { installJpegDecoderGuard, type DecoderInit } from "../jpeg-decoder-guard";

describe("JPEG ImageDecoder guard", () => {
  it("leaves the scope untouched when ImageDecoder is unavailable", () => {
    const scope: { ImageDecoder?: undefined } = {};
    installJpegDecoderGuard(scope);
    expect(scope.ImageDecoder).toBeUndefined();
  });

  it("forces colorSpaceConversion to none and keeps the static API", async () => {
    const received: DecoderInit[] = [];
    class FakeNativeDecoder {
      static async isTypeSupported(type: string): Promise<boolean> {
        return type === "image/jpeg" || type === "image/bmp";
      }
      init: DecoderInit;
      constructor(init: DecoderInit) {
        received.push(init);
        this.init = init;
      }
    }

    const scope: { ImageDecoder?: typeof FakeNativeDecoder } = { ImageDecoder: FakeNativeDecoder };
    installJpegDecoderGuard(scope);
    const Guarded = scope.ImageDecoder!;

    expect(await Guarded.isTypeSupported("image/jpeg")).toBe(true);

    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
    const decoder = new Guarded({ type: "image/jpeg", data: jpeg, colorSpaceConversion: "default", preferAnimation: false });
    new Guarded({ type: "image/bmp", data: new Uint8Array([0x42, 0x4d]) });

    expect(decoder).toBeInstanceOf(FakeNativeDecoder);
    expect(received).toHaveLength(2);
    expect(received.every((r) => r.colorSpaceConversion === "none")).toBe(true);
    expect(received[0].data).toBe(jpeg);
    expect(received[0].preferAnimation).toBe(false);
  });
});
