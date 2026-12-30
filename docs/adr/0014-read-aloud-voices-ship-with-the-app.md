# Read aloud voices ship with the app

Read aloud speaks French, English, Spanish, German, Italian, Portuguese and Dutch with the Pocket TTS models of Kyutai. The text of a document must not leave the computer ([0001](0001-documents-never-leave-the-computer.md)), so the models run on the computer. The package of each system contains them, and Read aloud works at the first click without a download.

A separate program, `ezreader-voice`, runs the models. EzReader starts it when the user clicks Read aloud and talks to it through its standard input and output. It opens no network port and contains no network code.

## Considered Options

- **The voices of Windows**: they depend on the language packs of the user, and the natural voices are not open to other apps.
- **Voices as a second download**: a smaller installer, but the first click then needs a connection, an explanation and a second update path.
- **The engine inside EzReader**: the engine needs AVX2 instructions, which are chosen when it is compiled. EzReader itself would then not start on an old processor. A separate program also returns its memory (about 470 MB) when reading stops, and a crash does not close the documents.
- **Other engines**: Piper and Kokoro depend on espeak-ng (GPL). Supertonic 3 speaks more languages, but starts later and uses more memory.

## Consequences

- The Windows installer grows from about 5 MB to about 825 MB. The disk image and the AppImage grow by the same amount. NSIS cannot make an installer larger than 2 GB. The updater waits up to eight hours for a download, and stops after two minutes without progress.
- The models are not in Git. `npm run build:voice` downloads them once from Hugging Face at a fixed revision, checks their SHA-256, removes the parts that EzReader does not use and stores the large weights in 8 bits.
- Thirteen voices are in Git, in `src-tauri/voice/recorded/`. Hans is a ready-made voice of Kyutai, which the build downloads. The part of the model that turns a recording into a voice is only given to people with a Hugging Face account, so the build cannot make the others. The recorded voices are the same files as in EzVoice. `voices/NOTICE.txt` gives the source of each voice.
- The speakers of Orlane, Loïc, Violet and Cristina gave their recordings for EzVoice and EzReader. They confirmed this for EzReader on 30 December 2026. These recordings have no public license.
- Brad, Carmen, Pablo and João come from people who gave their recording to the Unmute Voice Donation Project and agreed to voice cloning. Anneke and Kees come from the voice datasets of the Open Home Foundation (CC0). Heidi, Bianca and Mario come from LibriVox readers, through the CML-TTS dataset (CC BY 4.0). These readers released their recordings to the public domain.
- The voices have neutral first names and do not name the speakers. Remove a voice if its speaker asks. Two voices must not come from the same recording, and a test checks their sources.
- A release build fails if a voice is missing or does not speak. Development builds work without the voices.
- The models are under CC BY 4.0. The voices are under CC BY 4.0 or CC0, or were given for EzVoice and EzReader. `voices/NOTICE.txt` names their sources and must stay next to them.
- All systems have the same voices. The models are the same files everywhere, and only the program changes. On x64 processors it needs AVX2. On Apple Silicon it uses the NEON instructions, which all these processors have. The macOS program contains both versions.
- The AppImage contains the GStreamer plugins, because WebKitGTK plays sound through them. Without them, Read aloud is silent on a system that does not have the correct plugins.
