# MP3 files are made with LAME, in the read aloud helper

EzReader saves a PDF or a book as an MP3 file. LAME makes the file. It is compiled into `ezreader-voice.exe`, the helper that already runs the voices ([0014](0014-read-aloud-voices-ship-with-the-app.md)).

LAME is under the LGPL, while EzReader is under the MIT license. `src-tauri/deny.toml` allows the LGPL for the two LAME packages only. The source of the helper is public, so anyone can build it again with another version of LAME, as the LGPL asks. `voices/LAME-LICENSE.txt` contains the license.

## Considered Options

- **The encoder of Windows (Media Foundation)**: nothing to bundle, but the N editions of Windows do not have it.
- **LAME inside EzReader**: the sound then goes from the helper to EzReader before it is compressed, and the C code of LAME runs in the process that holds the documents.
- **M4A or Opus files**: smaller, but old players and car radios do not read them.

## Consequences

- Each export starts its own helper. The person can listen to Read aloud at the same time. The two helpers then use about 950 MB of memory.
- The helper of an export has a low priority, so EzReader stays fast.
- One hour of speech takes about 34 MB, and 6 to 9 minutes of work on a recent computer.
- The file gets its name only when it is complete. If the person stops the export, or if EzReader closes, the helper deletes the unfinished file.
