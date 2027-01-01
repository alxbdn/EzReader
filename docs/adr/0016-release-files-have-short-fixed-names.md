# Release files have short, fixed names

A release had 13 files with names such as `ezreader-1.8.1-win-x64-setup.exe`. Each system has one processor type, and the release page already shows the version, so the long names added nothing. The files are now `ezreader.exe`, `ezreader.msix`, `ezreader.dmg` and `ezreader.AppImage`, with one provenance file for all of them.

The Update button finds its file by this name. An installed EzReader keeps the names of its own version, so a new name breaks the update of each earlier version. Do not change these names again without a plan for the installed versions.

## Considered Options

- **Keep the version and the processor in the name**: useful only if one release has files for more than one processor.
- **Keep the Homebrew tap**: almost nobody used it. The tap also held the macOS files that the Update button read. macOS now reads the same release as the other systems.
- **Keep the portable Linux program**: the AppImage does the same work and contains the libraries that the portable program expected on the computer.
- **Keep the `.deb`**: almost nobody downloaded it. Without an apt repository, `apt upgrade` never updated it, and each update asked for the administrator password.
- **Keep the Flatpak**: it packed the `.deb` again. Flathub accepts only a build from the source code, and a Flatpak outside Flathub gets no updates.

## Consequences

The first release with short names also holds the Windows installer under its old name, so that 1.8.1 and earlier versions find it. That release is 2.0.0. Later releases hold only the short name. The `.deb` and the portable Linux program of 1.8.1 show the release page instead.

On macOS, 1.8.1 and earlier versions look for updates in the `alxbdn/homebrew-ezreader` repository. It must publish the first release with short names, then it can be archived. It must not be deleted.
