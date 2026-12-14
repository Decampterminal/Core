"""Read-only checks shared by the release verifier and its offline tests."""
from hashlib import sha256
import json
import re
import stat
import struct

TARGETS = ("macOS-arm64.zip", "macOS-x64.zip", "Windows-x64-Setup.exe")
RUNTIME = ("room.html", "policy.cjs", "chart-frame.cjs", "workspace-menu.cjs", "telegram.cjs", "main.cjs", "market.cjs", "pools.json",
           "preload.cjs", "connection.cjs", "connection-store.cjs", "rpc.cjs", "network.json")


def require(ok, label):
    if not ok:
        raise ValueError(label)


def unique_keys(pairs):
    obj = dict(pairs)
    require(len(obj) == len(pairs), "Duplicate JSON field")
    return obj


def read_manifest(path, version):
    data = json.loads(path.read_bytes(), object_pairs_hook=unique_keys)
    require(re.fullmatch(r"\d+\.\d+\.\d+", version) and data.get("version") == version,
            "Release version mismatch")
    rows = data.get("files")
    require(isinstance(rows, list) and [item.get("target") for item in rows] == list(TARGETS),
            "Expected the three release targets in manifest order")
    for item in rows:
        require(type(item.get("size")) is int and item["size"] > 0 and
                re.fullmatch(r"[a-f0-9]{64}", item.get("sha256", "")), "Invalid release size or digest")
    return rows


def digest_stream(stream):
    digest = sha256()
    for chunk in iter(lambda: stream.read(1024 * 1024), b""):
        digest.update(chunk)
    return digest.digest()


def check_sums(path, expected):
    # Plain downloads may omit checksum files. When present they must agree
    # with the source manifest, never override it.
    try:
        info = path.lstat()
    except FileNotFoundError:
        return
    require(stat.S_ISREG(info.st_mode) and info.st_size <= 4096, "Invalid checksum file " + path.name)
    require(sorted(path.read_text(encoding="utf-8").splitlines()) == sorted(expected),
            "Checksum list mismatch: " + path.name)


def check_installers(folder, version, manifest):
    """Verify every outer file before parsing any ZIP or invoking 7-Zip."""
    verified, lines = [], []
    for item in read_manifest(manifest, version):
        name = f"decapm-{version}-{item['target']}"
        path = folder / name
        info = path.lstat()
        require(stat.S_ISREG(info.st_mode), "Expected a regular installer: " + name)
        require(info.st_size == item["size"], "Size mismatch: " + name)
        with path.open("rb") as file:
            digest = digest_stream(file).hex()
        require(digest == item["sha256"], "SHA-256 mismatch: " + name)
        lines.append(digest + "  " + name)
        check_sums(folder / (name + ".sha256"), lines[-1:])
        verified.append({"file": name, "size": info.st_size, "sha256": digest})
    check_sums(folder / "SHA256SUMS.txt", lines)
    return verified


def check_payload(asar, source, version):
    """Check the ASAR header, file hashes, contiguous payload and source files."""
    marker, size, inner, length = struct.unpack_from("<4I", asar)
    base = 8 + size
    require(marker == 4 and size == inner + 4 and 0 <= inner - 4 - length < 4 and
            base <= len(asar), "Invalid ASAR header")
    header = asar[16:16 + length]
    index = json.loads(header, object_pairs_hook=unique_keys)["files"]
    require(set(index) == {*RUNTIME, "package.json"}, "Unexpected application contents")
    cursor = 0
    for name, info in sorted(index.items(), key=lambda pair: int(pair[1]["offset"])):
        require(not info.get("unpacked") and "link" not in info and info["offset"] == str(cursor)
                and type(info["size"]) is int and info["size"] > 0, "Invalid ASAR entry: " + name)
        start = base + cursor
        cursor += info["size"]
        raw = asar[start:base + cursor]
        seal = info["integrity"]
        block = seal["blockSize"]
        require(len(raw) == info["size"] and seal["algorithm"] == "SHA256" and
                seal["hash"] == sha256(raw).hexdigest() and type(block) is int and block > 0 and
                seal["blocks"] == [sha256(raw[i:i + block]).hexdigest() for i in range(0, len(raw), block)],
                "ASAR integrity mismatch: " + name)
        if name == "package.json":
            require(json.loads(raw, object_pairs_hook=unique_keys) == {
                "name": "decapm", "productName": "decapm", "main": "main.cjs", "version": version
            }, "Unexpected packaged metadata")
        else:
            require(raw == (source / name).read_bytes(), "Stale " + name)
    require(base + cursor == len(asar), "Unexpected ASAR payload length")
    return sha256(header).hexdigest()
