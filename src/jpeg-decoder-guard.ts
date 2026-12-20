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

export function installJpegDecoderGuard(scope: ImageDecoderScope): void {
  const NativeDecoder = scope.ImageDecoder;
  if (!NativeDecoder) return;
  scope.ImageDecoder = class GuardedImageDecoder extends NativeDecoder {
    constructor(init: DecoderInit) {
      super({ ...init, colorSpaceConversion: "none" });
    }
  };
}
