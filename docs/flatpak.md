# Flatpak

EzReader ships as a Flatpak with the app ID `io.github.alxbdn.EzReader`.

## Files

- `flatpak/io.github.alxbdn.EzReader.yml`: the manifest. It repackages the release `.deb` on the GNOME runtime, which already provides WebKitGTK 4.1, and builds the CUPS `lp` and `lpstat` tools that printing uses.
- `flatpak/io.github.alxbdn.EzReader.desktop`: the launcher, with the PDF, EPUB and CBZ file types.
- `flatpak/io.github.alxbdn.EzReader.metainfo.xml`: the AppStream listing shown in software centers.
- `scripts/flatpak-local.py`: writes a copy of the manifest that uses a local `.deb` and adds the release being built to the metainfo.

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

1. Fork `flathub/flathub` and branch from `new-pr`.
2. Add the manifest, the desktop file and a `flathub.json` containing `{"only-arches": ["x86_64"]}`.
3. In that manifest, replace the local metainfo source with the release asset, so each release brings its own entry:

   ```yaml
   - type: file
     url: https://github.com/alxbdn/EzReader/releases/download/vX.Y.Z/io.github.alxbdn.EzReader.metainfo.xml
     sha256: <sha256 of the asset>
     x-checker-data:
       type: json
       url: https://api.github.com/repos/alxbdn/ezreader/releases/latest
       url-query: .assets[] | select(.name == "io.github.alxbdn.EzReader.metainfo.xml") | .browser_download_url
   ```

4. Open the pull request against `new-pr`. Once it is merged, Flathub creates `flathub/io.github.alxbdn.EzReader`, and its external data checker opens a pull request there for every new GitHub release.
5. Verify the app on Flathub by adding the token it gives under `https://alxbdn.github.io/.well-known/org.flathub.VerifiedApps.txt`.
