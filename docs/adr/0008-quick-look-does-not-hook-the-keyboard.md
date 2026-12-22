# Quick look does not hook the keyboard

The quick look helper opens a PDF when the person presses Space in File Explorer. It first watched the keyboard of the whole system, and Avast reported it as suspicious. It now follows the focus and takes the Space key only while a list of files has the focus (#310).

## Considered Options

- **A low-level keyboard hook**: simpler and immediate, but it is what a keylogger does. We did this and dropped it.
- **Signing the helper**: it would reduce the reports, but the SignPath Foundation declined our application (#172), and Windows files are not signed today.

## Consequences

When Space is pressed on something other than a PDF, the helper releases the key and sends it to File Explorer again.
