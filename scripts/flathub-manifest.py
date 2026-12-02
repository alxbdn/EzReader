import hashlib
import pathlib
import sys
import urllib.request

APP_ID = "io.github.alxbdn.EzReader"
RELEASES = "https://github.com/alxbdn/EzReader/releases/download"


def sha256_of(url):
    with urllib.request.urlopen(url) as response:
        return hashlib.sha256(response.read()).hexdigest()


def main(version, out):
    root = pathlib.Path(__file__).resolve().parent.parent / "flatpak"
    out = pathlib.Path(out).resolve()
    out.mkdir(parents=True, exist_ok=True)
    tag = f"v{version.removeprefix('v')}"
    number = tag[1:]

    deb_url = f"{RELEASES}/{tag}/ezreader_{number}_amd64.deb"
    metainfo_url = f"{RELEASES}/{tag}/{APP_ID}.metainfo.xml"

    manifest = (root / f"{APP_ID}.yml").read_text()
    lines = manifest.splitlines(keepends=True)
    for index, line in enumerate(lines):
        if line.strip().startswith("url: https://github.com/alxbdn/ezreader/releases/download/"):
            lines[index] = f"        url: {deb_url}\n"
            lines[index + 1] = f"        sha256: {sha256_of(deb_url)}\n"
    manifest = "".join(lines)

    local_metainfo = f"      - type: file\n        path: {APP_ID}.metainfo.xml\n"
    if local_metainfo not in manifest:
        sys.exit("The metainfo source was not found in the manifest")
    remote_metainfo = (
        "      - type: file\n"
        f"        url: {metainfo_url}\n"
        f"        sha256: {sha256_of(metainfo_url)}\n"
        "        x-checker-data:\n"
        "          type: json\n"
        "          url: https://api.github.com/repos/alxbdn/ezreader/releases/latest\n"
        f'          url-query: .assets[] | select(.name == "{APP_ID}.metainfo.xml") | .browser_download_url\n'
    )
    manifest = manifest.replace(local_metainfo, remote_metainfo)

    (out / f"{APP_ID}.yml").write_text(manifest)
    (out / f"{APP_ID}.desktop").write_text((root / f"{APP_ID}.desktop").read_text())
    (out / "flathub.json").write_text('{\n  "only-arches": ["x86_64"]\n}\n')


if __name__ == "__main__":
    main(*sys.argv[1:3])
