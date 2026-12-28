# Read aloud voices ship with the app

Read aloud speaks French and English with the Pocket TTS models of Kyutai. The text of a document must not leave the computer ([0001](0001-documents-never-leave-the-computer.md)), so the models run on the computer. The Windows installer contains them, and Read aloud works at the first click without a download.

A separate program, `ezreader-voice.exe`, runs the models. EzReader starts it when the user clicks Read aloud and talks to it through its standard input and output. It opens no network port and contains no network code.

## Considered Options

- **The voices of Windows**: they depend on the language packs of the user, and the natural voices are not open to other apps.
- **Voices as a second download**: a smaller installer, but the first click then needs a connection, an explanation and a second update path.
- **The engine inside EzReader**: the engine needs AVX2 instructions, which are chosen when it is compiled. EzReader itself would then not start on an old processor. A separate program also returns its memory (about 400 MB) when reading stops, and a crash does not close the documents.
- **Other engines**: Piper and Kokoro depend on espeak-ng (GPL). Supertonic 3 speaks more languages, but starts later and uses more memory.

## Consequences

- The installer grows from about 5 MB to about 120 MB. The updater therefore waits up to one hour for a download.
- The models are not in Git. `npm run build:voice` downloads them once from Hugging Face at a fixed revision, checks their SHA-256, removes the parts that EzReader does not use and stores the large weights in 8 bits.
- One voice is in Git, in `src-tauri/voice/recorded/`, because Kyutai has no French man among its ready-made voices. The part of the model that turns a recording into a voice is only given to people with a Hugging Face account, so the build cannot make it. `fr.alex.voice` comes from `voice-donations/2181_enhanced.wav` of `kyutai/tts-voices` (1.12 s to 9.2 s), with `pocket-tts export-voice` 3.3.0 and the French model at revision `3e82814a68665eec246ff649b14c71331f955c06`. Only add a recording whose speaker agreed to this use.
- A release build fails if a voice is missing or does not speak. Development builds work without the voices.
- The models are under CC BY 4.0, the voices under CC BY 4.0 or CC0. `voices/NOTICE.txt` names their authors and must stay next to them.
- Linux and macOS do not have Read aloud yet.
