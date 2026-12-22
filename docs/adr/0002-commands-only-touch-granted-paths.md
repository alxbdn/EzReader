# Commands only touch paths the person opened or picked

The window shows untrusted documents, and a security audit showed that a script running in it could make the back end write a program into the Startup folder or read any file. The back end now refuses any path that the person did not open, drop or pick, apart from its own temporary files (#77).

## Consequences

- Every new command that takes a path must check it with `grants`, even when the path "obviously" comes from a dialog.
- File dialogs run in the back end. A path picked by a dialog of the window would bypass the check.
