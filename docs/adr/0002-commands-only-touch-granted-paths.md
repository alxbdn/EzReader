# Commands only touch paths the person opened or picked

The window shows untrusted documents, and a security audit showed that a script running in it could make the back end write a program into the Startup folder or read any file. The back end now refuses any path that the person did not open, drop or pick, apart from its own temporary files (#77).

## Consequences

- Every new command that takes a path must check it with `grants`, even when the path "obviously" comes from a dialog.
- A granted path is a type, not a habit. A command gets a `RequestedPath`, and only `grants.rs` can turn it into a `GrantedFile`, a `ReadOnlyFile` or a `GrantedFolder`. The engines accept only these types, so a forgotten check does not compile, and a read-only file ([ADR 0019](0019-a-folder-gives-read-access.md)) cannot go to an engine that writes.
- The compiler does not see a command that takes a plain `String` and opens the file itself. The review must refuse that.
- File dialogs run in the back end. A path picked by a dialog of the window would bypass the check.
