export interface DecoderInit {
  type: string;
  data: unknown;
  colorSpaceConversion?: string;
  [key: string]: unknown;
}

export interface DecoderConstructor {
  new (init: DecoderInit): object;
  isTypeSupported?: (type: string) => Promise<boolean>;
}

export interface ImageDecoderScope {
  ImageDecoder?: DecoderConstructor;
}

function readExifOrientation(data: Uint8Array, tiffStart: number, end: number): number {
  if (tiffStart + 8 > end) return 0;
  const littleEndian = data[tiffStart] === 0x49 && data[tiffStart + 1] === 0x49;
  const bigEndian = data[tiffStart] === 0x4d && data[tiffStart + 1] === 0x4d;
  if (!littleEndian && !bigEndian) return 0;

  const u16 = (at: number): number =>
    littleEndian ? (data[at] | (data[at + 1] << 8)) : ((data[at] << 8) | data[at + 1]);
  const u32 = (at: number): number =>
    littleEndian
      ? data[at] + data[at + 1] * 0x100 + data[at + 2] * 0x10000 + data[at + 3] * 0x1000000
      : data[at] * 0x1000000 + data[at + 1] * 0x10000 + data[at + 2] * 0x100 + data[at + 3];

  const ifdOffset = u32(tiffStart + 4);
  if (ifdOffset < 8) return 0;
  const ifd = tiffStart + ifdOffset;
  if (ifd + 2 > end) return 0;
  const count = u16(ifd);
  for (let i = 0; i < count; i++) {
    const entry = ifd + 2 + i * 12;
    if (entry + 12 > end) return 0;
    if (u16(entry) === 0x0112) return u16(entry + 8);
  }
  return 0;
}

export function exifOrientation(data: Uint8Array): number {
  if (data.length < 4 || data[0] !== 0xff || data[1] !== 0xd8) return 1;
  let pos = 2;
  while (pos + 4 <= data.length) {
    if (data[pos] !== 0xff) return 1;
    const marker = data[pos + 1];
    if (marker === 0xff) {
      pos++;
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) return 1;
    const segLen = (data[pos + 2] << 8) | data[pos + 3];
    if (segLen < 2) return 1;
    const payload = pos + 4;
    if (
      marker === 0xe1 &&
      segLen >= 16 &&
      payload + 6 <= data.length &&
      data[payload] === 0x45 &&
      data[payload + 1] === 0x78 &&
      data[payload + 2] === 0x69 &&
      data[payload + 3] === 0x66 &&
      data[payload + 4] === 0x00 &&
      data[payload + 5] === 0x00
    ) {
      const orientation = readExifOrientation(data, payload + 6, Math.min(data.length, pos + 2 + segLen));
      if (orientation > 0) return orientation;
    }
    pos += 2 + segLen;
  }
  return 1;
}

function asBytes(input: unknown): Uint8Array | null {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  return null;
}

export function installJpegDecoderGuard(scope: ImageDecoderScope): void {
  const NativeDecoder = scope.ImageDecoder;
  if (!NativeDecoder) return;
  scope.ImageDecoder = class GuardedImageDecoder extends NativeDecoder {
    constructor(init: DecoderInit) {
      if (init.type === "image/jpeg") {
        const bytes = asBytes(init.data);
        if (!bytes || exifOrientation(bytes) > 1) {
          throw new Error("JPEG EXIF orientation delegated to pdf.js");
        }
      }
      super({ ...init, colorSpaceConversion: "none" });
    }
  };
}
