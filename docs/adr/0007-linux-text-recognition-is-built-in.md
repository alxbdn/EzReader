# Text recognition on Linux uses models built into the app

Windows and macOS include text recognition. Linux does not, and the first version needed Tesseract to be installed. EzReader now contains the PaddleOCR models, so scans can be selected without any setup and without going online (#100).

## Consequences

The Linux package is larger (about 10 MB of models) and contains ONNX Runtime. Windows and macOS keep the recognition of the system.
