"""Offline RC checks for the three distribution files. No app is executed here."""
from argparse import ArgumentParser
from hashlib import sha256
from pathlib import Path
from subprocess import DEVNULL, CalledProcessError, run
from tempfile import TemporaryDirectory
from zipfile import BadZipFile, ZipFile
import json
import os
import plistlib
import stat
import struct
import sys

from package_integrity import check_installers, check_payload, digest_stream, require

here = Path(__file__).resolve().parent
version = json.loads((here / "package.json").read_bytes())["version"]
folder = Path(os.environ.get("AFTERBELL_RELEASE_DIR", here / "dist")).resolve()
tool = os.environ.get("SEVENZIP", "7z")


def check_resources(archive, root):
    count = 0
    suffix = "_CodeSignature/CodeResources"
    for path in archive.namelist():
        if not path.startswith(root) or not path.endswith("/" + suffix):
            continue
        prefix = path[:-len(suffix)]
        entries = plistlib.loads(archive.read(path)).get("files2", {})
        if prefix == root:
            require("hash2" in entries["Resources/app.asar"], "Missing Mac app resource seal")
        # Nested code identities are evaluated separately by native codesign.
        for name, record in entries.items():
            if "hash2" in record:
                with archive.open(prefix + name) as resource:
                    require(digest_stream(resource) == record["hash2"], "Mac resource mismatch: " + name)
                count += 1
    require(root + suffix in archive.namelist(), "Missing Mac resource list")
    return count


def check_mac(path, cpu):
    with ZipFile(path) as archive:
        require(len(set(archive.namelist())) == len(archive.infolist()), "Duplicate ZIP member")
        require(archive.testzip() is None, "Invalid ZIP CRC")
        root = "decapm.app/Contents/"
        info = plistlib.loads(archive.read(root + "Info.plist"))
        require(info["CFBundleShortVersionString"] == info["CFBundleVersion"] == version, "Wrong Mac version")
        require(info["CFBundleIdentifier"] == "app.afterbell.desktop" and
                info["CFBundleExecutable"] == "decapm", "Wrong Mac application")
        exe = root + "MacOS/decapm"
        require(archive.getinfo(exe).external_attr >> 16 & 0o111, "Missing executable permission")
        kind = {"arm64": 0x100000C, "x64": 0x1000007}[cpu]
        with archive.open(exe) as binary:
            require(struct.unpack("<II", binary.read(8)) == (0xFEEDFACF, kind), "Wrong Mac architecture")
        current = root + "Frameworks/Electron Framework.framework/Versions/Current"
        require(stat.S_ISLNK(archive.getinfo(current).external_attr >> 16), "Bad framework symlink")
        require(archive.read(current) == b"A", "Bad framework target")
        resources = check_resources(archive, root)
        asar = archive.read(root + "Resources/app.asar")
        header_hash = check_payload(asar, here, version)
        require(info["ElectronAsarIntegrity"]["Resources/app.asar"] == {
            "algorithm": "SHA256", "hash": header_hash
        }, "Mac ASAR header mismatch")
        return asar, {"cpu": cpu, "zipCrc": True, "resourceHashes": resources, "asarHeaderSha256": header_hash}


def check_pe(path, expected):
    with path.open("rb") as exe:
        require(exe.read(2) == b"MZ", "Missing PE header: " + path.name)
        exe.seek(60)
        exe.seek(struct.unpack("<I", exe.read(4))[0])
        magic, machine = struct.unpack("<4sH", exe.read(6))
        require(magic == b"PE\0\0" and machine in expected, "Unexpected PE architecture: " + path.name)


def check_windows(path):
    # NSIS can use an x86 launcher for the x64 application.
    check_pe(path, (0x14C, 0x8664))
    with TemporaryDirectory() as temp:
        dst = Path(temp)
        run([tool, "t", str(path)], check=True, stdout=DEVNULL)
        run([tool, "x", "-o" + temp, str(path), "decapm.exe", "resources/app.asar", "Uninstall.exe"],
            check=True, stdout=DEVNULL, stdin=DEVNULL)
        check_pe(dst / "decapm.exe", (0x8664,))
        check_pe(dst / "Uninstall.exe", (0x14C, 0x8664))
        asar = (dst / "resources/app.asar").read_bytes()
        header_hash = check_payload(asar, here, version)
        return asar, {"cpu": "x64", "archiveTest": True, "uninstallerPE": True, "asarHeaderSha256": header_hash}


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("tested_asar", nargs="?", type=Path, help="Reference app.asar from the tested build")
    parser.add_argument("--json", action="store_true", help="Write a JSON report to stdout on success")
    args = parser.parse_args()
    files = check_installers(folder, version, here.parent / "landing/releases.json")
    tested = args.tested_asar.read_bytes() if args.tested_asar else None
    for entry, cpu in zip(files, ("arm64", "x64", None)):
        path = folder / entry["file"]
        asar, checks = check_mac(path, cpu) if cpu else check_windows(path)
        if tested is None:
            tested = asar
        require(tested == asar, "Application archive mismatch: " + path.name)
        entry.update(checks, asarSha256=sha256(asar).hexdigest())
    common = sha256(tested).hexdigest()
    if args.json:
        print(json.dumps({"version": version, "files": files, "sharedAsarSha256": common,
                          "referenceAsarChecked": bool(args.tested_asar), "publisherVerified": False}, indent=2))
    else:
        for entry in files:
            print(entry["file"], "OK", entry["size"], "bytes SHA-256", entry["sha256"])
        print("Shared application SHA-256", common)
        print("Package integrity only. Check publisher signatures and notarization on native systems.")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, TypeError, KeyError, AttributeError, BadZipFile, struct.error,
            CalledProcessError, plistlib.InvalidFileException) as error:
        sys.exit("Package verification failed: " + str(error))
