import { fieldsOnScan } from "./scan-form";
import type { ScanJob } from "./scan-fields";

self.onmessage = ({ data, origin }: MessageEvent<ScanJob>) => {
  if (origin && origin !== self.location.origin) return;
  self.postMessage(fieldsOnScan(data.picture, data.read));
};
