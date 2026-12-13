"""Make a reproducible, byte-checked archive of the staged static site."""
from argparse import ArgumentParser
from hashlib import file_digest
from json import loads
from pathlib import Path
from shutil import copyfileobj
from tempfile import TemporaryDirectory
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED, ZIP_STORED

here = Path(__file__).resolve().parent
site = here / "dist"


def digest(stream):
    return file_digest(stream, "sha256").hexdigest()


def checked_files():
    reference = loads((here / "releases.json").read_bytes())
    version = reference["version"]
    if version != loads((here.parent / "desktop/package.json").read_bytes())["version"]:
        raise ValueError("Stale release version")
    entries = [{"file": f"decapm-{version}-{r['target']}", "available": True, **r}
               for r in reference["files"]]
    expected = {"version": version, "channel": "candidate", "files": entries}
    if len(entries) != 3 or loads((site / "releases.json").read_bytes()) != expected:
        raise ValueError("Stage all three installers before packing")
    binaries = {r["file"]: r["sha256"] for r in entries}
    required = {"index.html", "download.html", "docs.html", "widget-guide.html", "widgets.html",
                "favicon.ico", "apple-touch-icon.png", "site.webmanifest",
                "assets/favicon-16.png", "assets/favicon-32.png", "assets/favicon-48.png",
                "assets/favicon-192.png", "assets/favicon-512.png", "assets/nav-mark.svg",
                "_headers", "releases.json", "SHA256SUMS.txt", "site.js", "site.css",
                "templates/decapm-widget-kit.zip", "templates/decapm-widget-example.zip", *binaries}
    paths = {}
    for path in sorted(site.rglob("*")):
        name = path.relative_to(site)
        if path.is_symlink() or any(part.startswith(".") for part in name.parts):
            raise ValueError(f"Unexpected path in site output: {name}")
        if path.is_dir():
            continue
        if not path.is_file() or (name.as_posix() not in required and
                                  name.parts[0] not in {"templates", "tickers", "assets"}):
            raise ValueError(f"Unexpected file in site output: {name}")
        paths[name.as_posix()] = path
    if not required.issubset(paths):
        raise ValueError("Incomplete site output")
    sums = "".join(f"{sha}  {name}\n" for name, sha in binaries.items())
    if (site / "SHA256SUMS.txt").read_text(encoding="utf-8") != sums:
        raise ValueError("Incorrect SHA256SUMS.txt")
    for row in entries:
        path = paths[row["file"]]
        with path.open("rb") as stream:
            if path.stat().st_size != row["size"] or digest(stream) != row["sha256"]:
                raise ValueError(f"Installer verification failed: {path.name}")
    return version, paths, binaries


def pack(output, assets_only):
    if output.resolve().is_relative_to(site.resolve()):
        raise ValueError("Use an output directory outside landing/dist")
    version, paths, binaries = checked_files()
    if assets_only:
        paths = {name: path for name, path in paths.items() if name not in binaries}
    suffix = "assets" if assets_only else "full"
    output.mkdir(parents=True, exist_ok=True)
    archive = output / f"decapm-{version}-site-{suffix}.zip"
    with TemporaryDirectory(dir=output) as folder:
        stage = Path(folder) / archive.name
        with ZipFile(stage, "w") as bundle:
            for name, path in paths.items():
                info = ZipInfo(name)  # Fixed ZIP timestamp on every platform.
                info.create_system = 3
                info.external_attr = 0o100644 << 16
                info.compress_type = (ZIP_STORED if path.suffix in {".exe", ".zip", ".png", ".jpg", ".webp", ".woff2"}
                                      else ZIP_DEFLATED)
                with path.open("rb") as source, bundle.open(info, "w") as target:
                    copyfileobj(source, target, length=1024 * 1024)
        with ZipFile(stage) as bundle:
            if bundle.namelist() != list(paths):
                raise ValueError("Archive entries differ from the staged site")
            for name, path in paths.items():
                with path.open("rb") as source, bundle.open(name) as entry:
                    actual = digest(entry)
                    if digest(source) != actual or (name in binaries and actual != binaries[name]):
                        raise ValueError(f"Archive changed: {name}")
        stage.replace(archive)
    with archive.open("rb") as stream:
        print(digest(stream), archive)
    if assets_only:
        print("Add the three verified installers next to index.html before serving this copy.")


if __name__ == "__main__":
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=here / "archives")
    parser.add_argument("--assets-only", action="store_true",
                        help="Separate the three installers from the web assets for transport.")
    options = parser.parse_args()
    pack(options.output, options.assets_only)
