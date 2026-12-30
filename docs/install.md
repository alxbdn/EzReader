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
$u = @((irm https://api.github.com/repos/alxbdn/EzReader/releases/latest).assets.browser_download_url -like '*.exe')[0]
iwr "$u" -OutFile "$env:TEMP\ezreader-setup.exe"; & "$env:TEMP\ezreader-setup.exe"
```

## macOS

EzReader operates on macOS 11 or later, on Intel and Apple Silicon.

Download the disk image (`.dmg`) from the [latest release](https://github.com/alxbdn/EzReader/releases/latest). Open it and move EzReader to the Applications folder.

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
curl -sL https://api.github.com/repos/alxbdn/EzReader/releases/latest | grep -o 'https://[^"]*\.deb' | xargs curl -L -o ezreader.deb
sudo apt install ./ezreader.deb
```

**Flatpak.** These commands install the sandboxed version. To update it, type the same commands again.

```bash
curl -sL https://api.github.com/repos/alxbdn/EzReader/releases/latest | grep -o 'https://[^"]*\.flatpak' | xargs curl -L -o ezreader.flatpak
flatpak install --user ./ezreader.flatpak
```

**AppImage.** This version does not need an installation:

```bash
curl -sL https://api.github.com/repos/alxbdn/EzReader/releases/latest | grep -o 'https://[^"]*\.AppImage' | xargs curl -L -o ezreader.AppImage
chmod +x ezreader.AppImage && ./ezreader.AppImage
```

## Files of a release

Each [release](https://github.com/alxbdn/EzReader/releases/latest) contains these files:

| System | File | Description |
|--------|------|-------------|
| **Windows** | `ezreader.exe` | Installer |
| | `ezreader.msix` | Package for the Microsoft Store. Windows does not install it directly, because only the Store signs it. |
| **Linux** | `ezreader.deb` | Package for Debian and Ubuntu |
| | `ezreader.AppImage` | One file for all distributions. Make it executable with `chmod +x`. |
| | `ezreader.flatpak` | Sandboxed Flatpak package |
| **macOS** | `ezreader.dmg` | Disk image for Intel and Apple Silicon |
| **All** | `ezreader.intoto.jsonl` | Signed build provenance of the files above |
| | `ezreader-reports.zip` | Security and performance reports |

The file names do not change between versions. Version 1.8.1 and earlier versions have longer file names.

## Update

The opening screen shows a green check when your version is the latest one. If a new version is available, the opening screen shows an **Update** button.

You can also update EzReader with a command:

- **Microsoft Store:** `winget upgrade --id 9P9PVN4DRVS8`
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
