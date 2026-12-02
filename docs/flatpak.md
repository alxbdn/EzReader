# Flatpak

EzReader ships as a Flatpak with the app ID `io.github.alxbdn.EzReader`.

## Files

- `flatpak/io.github.alxbdn.EzReader.yml`: the manifest. It repackages the release `.deb` on the GNOME runtime, which already provides WebKitGTK 4.1, and builds the CUPS `lp` and `lpstat` tools that printing uses.
- `flatpak/io.github.alxbdn.EzReader.desktop`: the launcher, with the PDF, EPUB and CBZ file types.
- `flatpak/io.github.alxbdn.EzReader.metainfo.xml`: the AppStream listing shown in software centers.
- `scripts/flatpak-local.py`: writes a copy of the manifest that uses a local `.deb` and adds the release being built to the metainfo.
- `scripts/flathub-manifest.py`: writes the Flathub submission files for a published release.

## CI and releases

The `build-flatpak` job of the Linux workflow builds the Flatpak from the `.deb` of the same run and checks that every library resolves. On a release, it attaches `ezreader-X.Y.Z-linux-x64.flatpak`, its provenance and the release's `io.github.alxbdn.EzReader.metainfo.xml` to the GitHub release.

Inside the sandbox, the app does not update itself: the welcome screen always shows it as up to date, and updates come from the Flatpak remote.

## Build locally

```bash
flatpak install --user flathub org.gnome.Platform//51 org.gnome.Sdk//51
flatpak-builder --user --install --force-clean build flatpak/io.github.alxbdn.EzReader.yml
flatpak run io.github.alxbdn.EzReader
```

## Flathub

Submit after a release built with the `build-flatpak` job, because the Flathub manifest downloads that release's `.deb` and metainfo.

1. Generate the submission files from the release:

   ```bash
   python3 scripts/flathub-manifest.py vX.Y.Z flathub-submission
   ```

   This writes the manifest with the release URLs and checksums, the desktop file and `flathub.json` (x86_64 only).
2. Fork `flathub/flathub` on GitHub, keeping all branches, and create a branch from `new-pr`.
3. Copy the three files to the root of that branch, commit and push.
4. Open a pull request against `new-pr` titled `Add io.github.alxbdn.EzReader`, and fill in the checklist. Reviewers comment there, and a `bot, build` comment starts a test build.
5. Once merged, you are invited to `flathub/io.github.alxbdn.EzReader`. Accept within a week. From then on, Flathub's external data checker opens a pull request there for each new GitHub release, and merging it publishes the update.
6. To get the verified badge, sign in on flathub.org with the GitHub account `alxbdn` and verify the app from the developer portal.
