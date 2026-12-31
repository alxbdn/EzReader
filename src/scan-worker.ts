import { fieldsOnScan } from "./scan-form";
import type { ScanJob } from "./scan-fields";

self.onmessage = ({ data }: MessageEvent<ScanJob>) => self.postMessage(fieldsOnScan(data.picture, data.read));
