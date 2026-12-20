import { installJpegDecoderGuard, type ImageDecoderScope } from "./jpeg-decoder-guard";

installJpegDecoderGuard(globalThis as unknown as ImageDecoderScope);
