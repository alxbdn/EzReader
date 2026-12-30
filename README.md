<div align="center">

<img src="src-tauri/icons/128x128@2x.png" width="88" alt="EzReader logo">

# EzReader

**Listen to your ebooks. Read, sign and edit your PDFs.**<br>
Your files stay on your computer. No account, no cloud, no telemetry.

<a href="https://www.buymeacoffee.com/alxbdn"><img src=".github/readme/coffee.svg" width="56" alt="Buy me a coffee"></a>&emsp;&emsp;
<a href="#windows"><img src=".github/readme/windows.svg" width="56" alt="Install on Windows"></a>&nbsp;&nbsp;
<a href="#macos"><img src=".github/readme/macos.svg" width="56" alt="Install on macOS"></a>&nbsp;&nbsp;
<a href="#linux"><img src=".github/readme/linux.svg" width="56" alt="Install on Linux"></a>

<br>

<img src=".github/readme/listen.svg" width="860" alt="Listen to your ebooks. EzReader reads a page aloud and marks the spoken word.">

</div>

## Listen

Open a book or a PDF, then select **Read aloud**. A natural voice reads the text, and EzReader marks each word.

- **14 voices, 7 languages.** English, French, Spanish, German, Italian, Portuguese and Dutch.
- **Your speed, your place.** Change the speed, or click a sentence to start there.
- **MP3 files.** Save a book as an MP3 file, and listen to it on your phone or in your car.
- **No connection.** The voices operate on your computer.

Read aloud, MP3 files and Quick look are available on Windows.

## Features

<p align="center">
<img src=".github/readme/card-listen.svg" width="276" alt="Listen to your ebooks. A natural voice reads your books and PDFs."
><img src=".github/readme/card-look.svg" width="276" alt="Quick look. Select a PDF in File Explorer, then press Space."
><img src=".github/readme/card-edit.svg" width="276" alt="Edit the text. Click the text in a PDF, then change it."
><img src=".github/readme/card-redact.svg" width="276" alt="Remove private data. Find emails and IBANs, then remove them."
><img src=".github/readme/card-straighten.svg" width="276" alt="Straighten scans. Make crooked pages straight, white and sharp."
><img src=".github/readme/card-small.svg" width="276" alt="Make files small. Set a maximum size and keep the best quality.">
</p>

EzReader also annotates, signs, compares, converts and protects your PDFs. It opens EPUB books, CBZ comics, Markdown files and web pages.

[See all the features](https://github.com/alxbdn/EzReader/wiki/Features)

## Install

### Windows

```powershell
winget install --id 9P9PVN4DRVS8 --source msstore
```

Or get EzReader from the [Microsoft Store](https://apps.microsoft.com/detail/9P9PVN4DRVS8).

### macOS

Download the `.dmg` file from the [latest release](https://github.com/alxbdn/EzReader/releases/latest). macOS blocks EzReader at the first start: the [installation guide](docs/install.md#macos) tells you how to open it.

### Linux

Download the `.deb`, `.flatpak` or `.AppImage` file from the [latest release](https://github.com/alxbdn/EzReader/releases/latest).

For other files, updates and file verification, read the [installation guide](docs/install.md).

## Privacy and security

- EzReader does not send your documents to a server.
- At startup, EzReader asks GitHub for the latest version number. It sends no other request on its own.
- Scripts in documents do not run.

[Privacy policy](.github/PRIVACY.md) · [Security policy](.github/SECURITY.md) · [OpenSSF Best Practices](https://www.bestpractices.dev/projects/16825) · [OpenSSF Scorecard](https://scorecard.dev/viewer/?uri=github.com/alxbdn/EzReader)

## Contribute

To build EzReader or send a change, read the [contributing guide](.github/CONTRIBUTING.md) and the [architecture](architecture.md). To report a problem, open an [issue](https://github.com/alxbdn/EzReader/issues).

EzReader is free. If it helps you, you can [buy me a coffee](https://www.buymeacoffee.com/alxbdn).

## Credits

EzReader started as a fork of [PDF Rider](https://github.com/pleymor/pdf-rider) by pleymor. It uses [PDF.js](https://mozilla.github.io/pdf.js/) by Mozilla and [LAME](https://lame.sourceforge.io).

[MIT license](LICENSE)
