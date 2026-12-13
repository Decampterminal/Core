"""Store a macOS app bundle without dereferencing framework symlinks."""
from pathlib import Path
import os
import shutil
import stat
import sys
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

# Windows extracts Unix file modes as regular, non-executable files.
# Restore executable bits for thin and universal Mach-O binaries.
MACH_O = {bytes.fromhex(m) for m in (
    "feedface", "cefaedfe", "feedfacf", "cffaedfe",
    "cafebabe", "bebafeca", "cafebabf", "bfbafeca",
)}

app = Path(sys.argv[1])
archive = Path(sys.argv[2])
with ZipFile(archive, "w", ZIP_DEFLATED, compresslevel=9) as z:
    for file in sorted(app.rglob("*")):
        name = file.relative_to(app.parent).as_posix()
        if file.is_symlink():
            info = ZipInfo(name)
            info.create_system = 3
            info.external_attr = (stat.S_IFLNK | 0o777) << 16
            z.writestr(info, os.readlink(file).replace(os.sep, "/"))
        elif os.name == "nt":
            info = ZipInfo.from_file(file, name)
            info.create_system = 3
            if file.is_dir():
                info.external_attr = ((stat.S_IFDIR | 0o755) << 16) | 0x10
                z.writestr(info, b"")
                continue
            info.compress_type = ZIP_DEFLATED
            with file.open("rb") as src:
                mode = 0o755 if src.read(4) in MACH_O else 0o644
                src.seek(0)
                info.external_attr = (stat.S_IFREG | mode) << 16
                with z.open(info, "w") as dst:
                    shutil.copyfileobj(src, dst, 1024 * 1024)
        else:
            z.write(file, name)
with ZipFile(archive) as z:
    assert z.testzip() is None
    assert z.getinfo("decapm.app/Contents/MacOS/decapm").external_attr >> 16 & 0o111
    link = "decapm.app/Contents/Frameworks/Electron Framework.framework/Versions/Current"
    assert z.getinfo(link).external_attr >> 16 & 0o170000 == 0o120000
    assert z.read(link) == b"A"
