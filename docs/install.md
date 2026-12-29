# Install EzReader

The [README](../README.md#install) gives the short commands. This guide gives the other installation methods, the updates and the file checks.

## Windows

EzReader operates on 64-bit Windows 10 (2004 or later) and Windows 11.

To install EzReader from the Microsoft Store, type this command in PowerShell or the Terminal:

```powershell
winget install --id 9P9PVN4DRVS8 --source msstore --accept-package-agreements
```

To install EzReader without the Store, type these commands in PowerShell. They download the latest installer from GitHub and start it.

```powershell
$u = (irm https://api.github.com/repos/alxbdn/EzReader/releases/latest).assets.browser_download_url -like '*-win-x64-setup.exe'
iwr "$u" -OutFile "$env:TEMP\ezreader-setup.exe"; & "$env:TEMP\ezreader-setup.exe"
```

## macOS

EzReader operates on macOS 11 or later, on Intel and Apple Silicon.

To install EzReader with [Homebrew](https://brew.sh), type this command in Terminal:

```bash
brew install --cask alxbdn/ezreader/ezreader
```

To install EzReader without Homebrew, download the disk image from the [latest release](https://github.com/alxbdn/EzReader/releases/latest).

Apple did not notarize the disk image. As a result, macOS blocks EzReader at the first start.

- **On macOS 15 or later:** open EzReader one time. Then go to **System Settings > Privacy & Security** and click **Open Anyway**.
- **On an earlier version:** right-click EzReader in Applications and select **Open**.
- **In Terminal:** type this command.

```bash
xattr -dr com.apple.quarantine /Applications/EzReader.app
```

## Linux

EzReader operates on x64 computers.

**Debian and Ubuntu.** These commands download the latest package and install it:

```bash
curl -sL https://api.github.com/repos/alxbdn/EzReader/releases/latest | grep -o 'https://[^"]*_amd64\.deb' | xargs curl -LO
sudo apt install ./ezreader_*_amd64.deb
```

**Flatpak.** These commands install the sandboxed version. To update it, type the same commands again.

```bash
curl -sL https://api.github.com/repos/alxbdn/EzReader/releases/latest | grep -o 'https://[^"]*-linux-x64\.flatpak' | xargs curl -LO
flatpak install --user ./ezreader-*-linux-x64.flatpak
```

**Portable app.** This version does not need an installation:

```bash
curl -sL https://api.github.com/repos/alxbdn/EzReader/releases/latest | grep -o 'https://[^"]*-linux-x64"' | tr -d '"' | xargs curl -L -o ezreader
chmod +x ezreader && ./ezreader
```

## Files of a release

Each [release](https://github.com/alxbdn/EzReader/releases/latest) contains these files:

| System | File | Description |
|--------|------|-------------|
| **Windows** | `ezreader-<version>-win-x64-setup.exe` | Installer |
| **Linux** | `ezreader_<version>_amd64.deb` | Package for Debian and Ubuntu |
| | `ezreader-<version>-linux-x64.AppImage` | One file for all distributions. Make it executable with `chmod +x`. |
| | `ezreader-<version>-linux-x64.flatpak` | Sandboxed Flatpak package |
| | `ezreader-portable-<version>-linux-x64` | Portable app. Make it executable with `chmod +x`. |
| **macOS** | `ezreader-<version>-macos-universal.dmg` | Disk image for Intel and Apple Silicon |

## Update

The opening screen shows a green check when your version is the latest one. If a new version is available, the opening screen shows an **Update** button.

You can also update EzReader with a command:

- **Microsoft Store:** `winget upgrade --id 9P9PVN4DRVS8`
- **Homebrew:** `brew upgrade --cask ezreader`
- **GitHub:** type the installation commands again.

## Check a file

The release workflow signs the [build provenance](https://slsa.dev) of each file. To make sure that a file comes from this repository, use the [GitHub CLI](https://cli.github.com):

```bash
gh attestation verify <downloaded file> --repo alxbdn/EzReader
```

The file [`ezreader-reports.zip`](https://github.com/alxbdn/EzReader/releases/latest/download/ezreader-reports.zip) contains:

- the security report
- the performance report
- the software bills of materials (CycloneDX)
