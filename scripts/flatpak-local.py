import datetime
import pathlib
import re
import sys

APP_ID = "io.github.alxbdn.EzReader"


def main(version, deb, out):
    root = pathlib.Path(__file__).resolve().parent.parent / "flatpak"
    out = pathlib.Path(out).resolve()
    out.mkdir(parents=True, exist_ok=True)
    deb = pathlib.Path(deb).resolve()

    metainfo = (root / f"{APP_ID}.metainfo.xml").read_text()
    if f'<release version="{version}"' not in metainfo:
        today = datetime.date.today().isoformat()
        entry = (
            f'    <release version="{version}" date="{today}">\n'
            f'      <url type="details">https://github.com/alxbdn/EzReader/releases/tag/v{version}</url>\n'
            f"    </release>\n"
        )
        metainfo = metainfo.replace("  <releases>\n", "  <releases>\n" + entry, 1)
    (out / f"{APP_ID}.metainfo.xml").write_text(metainfo)
    (out / f"{APP_ID}.desktop").write_text((root / f"{APP_ID}.desktop").read_text())

    manifest = (root / f"{APP_ID}.yml").read_text()
    deb_source = re.compile(r"      - type: file\n        dest-filename: ezreader\.deb\n(?:(?:        |          ).*\n)+")
    manifest, count = deb_source.subn(
        f"      - type: file\n        dest-filename: ezreader.deb\n        path: {deb}\n", manifest, count=1
    )
    if count != 1:
        sys.exit("The EzReader .deb source was not found in the manifest")
    (out / f"{APP_ID}.yml").write_text(manifest)


if __name__ == "__main__":
    main(*sys.argv[1:4])
