import { describe, expect, it } from "vitest";
import { exifOrientation, installJpegDecoderGuard, type DecoderInit } from "../jpeg-decoder-guard";

function buildExifJpeg(orientation: number, bigEndian = false, extraApp0 = false): Uint8Array {
  const app0 = extraApp0 ? [0xff, 0xe0, 0x00, 0x06, 0x4a, 0x46, 0x49, 0x46] : [];
  const u16 = (v: number) => (bigEndian ? [(v >> 8) & 0xff, v & 0xff] : [v & 0xff, (v >> 8) & 0xff]);
  const u32 = (v: number) =>
    bigEndian
      ? [(v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff]
      : [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff];

  const tiff = [
    ...(bigEndian ? [0x4d, 0x4d] : [0x49, 0x49]),
    ...u16(42),
    ...u32(8),
    ...u16(2),
    ...u16(0x010f),
    ...u16(2),
    ...u32(4),
    ...u32(0),
    ...u16(0x0112),
    ...u16(3),
    ...u32(1),
    ...u16(orientation),
    0x00,
    0x00,
    ...u32(0),
  ];
  const exifHeader = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00];
  const segLen = 2 + exifHeader.length + tiff.length;
  return new Uint8Array([
    0xff,
    0xd8,
    0xff,
    ...app0,
    0xff,
    0xe1,
    (segLen >> 8) & 0xff,
    segLen & 0xff,
    ...exifHeader,
    ...tiff,
    0xff,
    0xda,
    0x00,
    0x02,
    0xff,
    0xd9,
  ]);
}

describe("JPEG ImageDecoder guard", () => {
  it("reads EXIF orientation in both little-endian and big-endian segments", () => {
    expect(exifOrientation(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBe(1);
    expect(exifOrientation(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]))).toBe(1);
    expect(exifOrientation(buildExifJpeg(1, false, true))).toBe(1);
    expect(exifOrientation(buildExifJpeg(6, false, true))).toBe(6);
    expect(exifOrientation(buildExifJpeg(8, true, false))).toBe(8);
    expect(exifOrientation(buildExifJpeg(3, true, true))).toBe(3);
  });

  it("ignores malformed or truncated EXIF payloads safely", () => {
    const truncated = buildExifJpeg(6).slice(0, 18);
    expect(exifOrientation(truncated)).toBe(1);
    const badIfd = buildExifJpeg(6);
    badIfd[16] = 0x02;
    badIfd[17] = 0x00;
    badIfd[18] = 0x00;
    badIfd[19] = 0x00;
    expect(exifOrientation(badIfd)).toBe(1);
  });

  it("forces colorSpaceConversion to none and rejects rotated EXIF JPEGs", async () => {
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

    const normal = buildExifJpeg(1);
    new Guarded({ type: "image/jpeg", data: normal });
    new Guarded({ type: "image/jpeg", data: normal.buffer.slice(0) });
    const padded = new Uint8Array(normal.length + 8);
    padded.set(normal, 4);
    new Guarded({ type: "image/jpeg", data: new DataView(padded.buffer, 4, normal.length), colorSpaceConversion: "default" });
    new Guarded({ type: "image/bmp", data: new Uint8Array([0x42, 0x4d]) });

    expect(received).toHaveLength(4);
    expect(received.every((r) => r.colorSpaceConversion === "none")).toBe(true);

    expect(() => new Guarded({ type: "image/jpeg", data: buildExifJpeg(6) })).toThrow(/EXIF orientation/);
    expect(() => new Guarded({ type: "image/jpeg", data: null })).toThrow(/EXIF orientation/);
  });
});
