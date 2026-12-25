# Recovery copies outlive a crash

EzReader deletes its temporary copies at the next start, so a crash or a power cut lost all unsaved changes. A changed document now also has a recovery copy in the user profile: the PDF, plus its annotations and form values as data. After a crash, the next start offers to restore or discard it.

The copy is not a finished PDF. A finished PDF would apply the redaction marks that the user has not confirmed, and the annotations would lose their page order and pending name.

## Considered Options

- **Save into the original file from time to time**: the user decides when their file changes, and a redaction cannot be undone.
- **Keep the temporary copies after a crash**: some of them are decrypted copies of protected documents.
- **Recognize a dead app by its process number**: the system reuses these numbers after a restart. Each running app locks its recovery folder instead, and the system releases the lock when the app dies.

## Consequences

- There is no recovery copy while a password is involved, even for a document whose password was removed but not saved. New features that move a document between windows must carry the `unlocked` flag.
- If the original file changed after the crash, the restored document asks where to save and never writes over the newer file.
- Every normal way to close a document must drop its recovery copy. If one is missed, the user sees a needless question, and loses nothing.
