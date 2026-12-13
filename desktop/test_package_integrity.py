"""Deterministic package checks. Fixtures never touch the installed app or release directory."""
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory
import json
import struct
import unittest

from package_integrity import TARGETS, RUNTIME, check_installers, check_payload

VERSION = "1.2.3"


class InstallerTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.folder = Path(temp.name)
        self.manifest = self.folder / "releases.json"
        self.files, self.lines, self.rows = [], [], []
        for i, target in enumerate(TARGETS):
            path = self.folder / f"decapm-{VERSION}-{target}"
            data = bytes([i]) * 16
            path.write_bytes(data)
            digest = sha256(data).hexdigest()
            self.files.append(path)
            self.lines.append(digest + "  " + path.name)
            self.rows.append({"target": target, "size": len(data), "sha256": digest})
        self.write_manifest()

    def write_manifest(self, version=VERSION):
        self.manifest.write_text(json.dumps({"version": version, "files": self.rows}))

    def check(self):
        return check_installers(self.folder, VERSION, self.manifest)

    def test_bare_downloads_and_matching_build_checksums(self):
        self.assertEqual([f["file"] for f in self.check()], [p.name for p in self.files])
        for path, line in zip(self.files, self.lines):
            (self.folder / (path.name + ".sha256")).write_text(line + "\n")
        (self.folder / "SHA256SUMS.txt").write_text("\n".join(reversed(self.lines)) + "\n")
        self.assertEqual([f["sha256"] for f in self.check()], [row["sha256"] for row in self.rows])

    def test_changed_byte_with_regenerated_checksum_fails_for_each_platform(self):
        for path in self.files:
            with self.subTest(file=path.name):
                data = path.read_bytes()
                changed = data[:-1] + b"x"
                path.write_bytes(changed)
                sidecar = self.folder / (path.name + ".sha256")
                sidecar.write_text(sha256(changed).hexdigest() + "  " + path.name + "\n")
                with self.assertRaisesRegex(ValueError, "SHA-256 mismatch"):
                    self.check()
                path.write_bytes(data)
                sidecar.unlink()

    def test_missing_truncated_or_non_regular_file(self):
        path = self.files[-1]
        path.write_bytes(b"short")
        with self.assertRaisesRegex(ValueError, "Size mismatch"):
            self.check()
        path.unlink()
        with self.assertRaises(FileNotFoundError):
            self.check()
        path.mkdir()
        with self.assertRaisesRegex(ValueError, "regular installer"):
            self.check()

    def test_target_swap_despite_equal_lengths(self):
        first, second = self.files[:2]
        first.write_bytes(second.read_bytes())
        with self.assertRaisesRegex(ValueError, "SHA-256 mismatch"):
            self.check()

    def test_manifest_version_duplicates_and_incomplete_target_list(self):
        self.write_manifest("1.2.2")
        with self.assertRaisesRegex(ValueError, "version mismatch"):
            self.check()
        self.write_manifest()
        self.manifest.write_text('{"version":"0.0.0",' + self.manifest.read_text()[1:])
        with self.assertRaisesRegex(ValueError, "Duplicate JSON field"):
            self.check()
        self.rows[-1] = self.rows[0]
        self.write_manifest()
        with self.assertRaisesRegex(ValueError, "release targets"):
            self.check()
        self.rows.pop()
        self.write_manifest()
        with self.assertRaisesRegex(ValueError, "release targets"):
            self.check()

    def test_wrong_filename_or_duplicate_in_checksum_lists(self):
        side = self.folder / (self.files[0].name + ".sha256")
        side.write_text(self.lines[1] + "\n")
        with self.assertRaisesRegex(ValueError, "Checksum list mismatch"):
            self.check()
        side.unlink()
        (self.folder / "SHA256SUMS.txt").write_text("\n".join(self.lines + self.lines[:1]))
        with self.assertRaisesRegex(ValueError, "Checksum list mismatch"):
            self.check()


class PayloadTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.folder = Path(temp.name)
        self.data = b""
        self.files = {}
        for name in (*RUNTIME, "package.json"):
            if name == "package.json":
                raw = json.dumps({"name": "decapm", "productName": "decapm",
                                  "main": "main.cjs", "version": VERSION}).encode()
            else:
                raw = name.encode()
                (self.folder / name).write_bytes(raw)
            self.files[name] = {"offset": str(len(self.data)), "size": len(raw), "integrity": {
                "algorithm": "SHA256", "hash": sha256(raw).hexdigest(), "blockSize": 8,
                "blocks": [sha256(raw[i:i + 8]).hexdigest() for i in range(0, len(raw), 8)]}}
            self.data += raw

    def check(self):
        header = json.dumps({"files": self.files}).encode()
        padded = header + bytes(-len(header) % 4)
        prefix = struct.pack("<4I", 4, len(padded) + 8, len(padded) + 4, len(header))
        digest = check_payload(prefix + padded + self.data, self.folder, VERSION)
        self.assertEqual(digest, sha256(header).hexdigest())

    def test_header_and_source_must_match_even_when_hashes_are_valid(self):
        self.check()
        (self.folder / "main.cjs").write_bytes(b"changed")
        with self.assertRaisesRegex(ValueError, "Stale main"):
            self.check()

    def test_tampered_block_hash_and_offsets(self):
        self.files["room.html"]["integrity"]["blocks"][0] = "0" * 64
        with self.assertRaisesRegex(ValueError, "ASAR integrity"):
            self.check()
        self.files["room.html"]["offset"] = "1"
        with self.assertRaisesRegex(ValueError, "ASAR entry"):
            self.check()

    def test_unlisted_bytes_or_files_must_not_be_accepted(self):
        self.data += b"extra"
        with self.assertRaisesRegex(ValueError, "payload length"):
            self.check()
        self.files["extra.js"] = {}
        with self.assertRaisesRegex(ValueError, "Unexpected application contents"):
            self.check()


if __name__ == "__main__":
    unittest.main()
