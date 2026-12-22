# PDF.js displays documents, Rust changes them

The window only displays documents. Everything that reads pictures from the disk or writes a PDF happens in Rust, so that document data is not processed in the part of the app that is exposed to untrusted content (#31).

## Consequences

Rust has no PDF renderer. Features that need the picture of a page (redaction with a picture, straighten, clean scan, print) render it with PDF.js and pass it to Rust. Both sides must agree on the rotation and the origin of the page.
