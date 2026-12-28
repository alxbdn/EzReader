# Read aloud voices ship with the app

Read aloud speaks French, English and Spanish with the Pocket TTS models of Kyutai. The text of a document must not leave the computer ([0001](0001-documents-never-leave-the-computer.md)), so the models run on the computer. The Windows installer contains them, and Read aloud works at the first click without a download.

A separate program, `ezreader-voice.exe`, runs the models. EzReader starts it when the user clicks Read aloud and talks to it through its standard input and output. It opens no network port and contains no network code.

## Considered Options

- **The voices of Windows**: they depend on the language packs of the user, and the natural voices are not open to other apps.
- **Voices as a second download**: a smaller installer, but the first click then needs a connection, an explanation and a second update path.
- **The engine inside EzReader**: the engine needs AVX2 instructions, which are chosen when it is compiled. EzReader itself would then not start on an old processor. A separate program also returns its memory (about 400 MB) when reading stops, and a crash does not close the documents.
- **Other engines**: Piper and Kokoro depend on espeak-ng (GPL). Supertonic 3 speaks more languages, but starts later and uses more memory.

## Consequences

- The installer grows from about 5 MB to about 230 MB. The updater therefore waits up to one hour for a download.
- The models are not in Git. `npm run build:voice` downloads them once from Hugging Face at a fixed revision, checks their SHA-256, removes the parts that EzReader does not use and stores the large weights in 8 bits. The French and Spanish models have 20 MB in common, which are stored once.
- A release build fails if a voice is missing or does not speak. Development builds work without the voices.
- The voices are under CC BY 4.0. `voices/NOTICE.txt` names their authors and must stay next to them.
- Linux and macOS do not have Read aloud yet.
