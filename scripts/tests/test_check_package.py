"""Exercise the package checker through the same CLI used by CI."""

import json
import stat
import struct
import subprocess
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
UUID = "io.github.kosako.herdr-streamdeck"
FOLDER = UUID + ".sdPlugin/"


def valid_entries(uuid=UUID, version="1.2.3.0"):
    manifest = json.dumps({"UUID": uuid, "Version": version}).encode()
    return [
        (FOLDER + "manifest.json", manifest),
        (FOLDER + "bin/plugin.js", b"plugin"),
        (FOLDER + "bin/package.json", b"{}"),
        (FOLDER + "bin/LICENSE", b"license"),
        (FOLDER + "bin/THIRD_PARTY_NOTICES.txt", b"notices"),
        (FOLDER + "ui/settings.html", b"<html></html>"),
        (FOLDER + "ui/settings.js", b"settings"),
    ]


class CheckPackageTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.package = Path(temporary.name) / "test.streamDeckPlugin"

    def write_package(self, entries):
        with zipfile.ZipFile(self.package, "w") as archive:
            for name, content in entries:
                archive.writestr(name, content)

    def run_checker(self, *args):
        return subprocess.run(
            [sys.executable, "-I", "scripts/check-package.py", str(self.package), *args],
            cwd=ROOT,
            capture_output=True,
            text=True,
            check=False,
        )

    def assert_rejected(self, result, code, detail):
        self.assertEqual(result.returncode, code, result.stderr)
        self.assertEqual(result.stdout, "")
        self.assertIn("check-package:", result.stderr)
        self.assertIn(detail, result.stderr)

    def test_valid_package(self):
        self.write_package(valid_entries())

        result = self.run_checker("--version", "1.2.3")

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout.strip(), "check-package: ok")
        self.assertEqual(result.stderr, "")

    def test_missing_required_file(self):
        for missing in ("bin/plugin.js", "ui/settings.js"):
            with self.subTest(missing=missing):
                entries = [entry for entry in valid_entries() if entry[0] != FOLDER + missing]
                self.write_package(entries)

                self.assert_rejected(self.run_checker(), 1, "missing file: " + FOLDER + missing)

    def test_unsafe_entry_names(self):
        for name in ("/absolute.txt", FOLDER + "bin/../escape.txt", FOLDER + "bin\\escape.txt"):
            with self.subTest(name=name):
                self.write_package(valid_entries() + [(name, b"unsafe")])

                self.assert_rejected(self.run_checker(), 1, "unsafe name or outside the plugin folder")

    def test_case_only_duplicate(self):
        self.write_package(valid_entries() + [(FOLDER + "BIN/plugin.js", b"duplicate")])

        self.assert_rejected(self.run_checker(), 1, "entry appears twice")

    def test_symlink_entry(self):
        link = zipfile.ZipInfo(FOLDER + "link")
        link.create_system = 3
        link.external_attr = (stat.S_IFLNK | 0o777) << 16
        self.write_package(valid_entries() + [(link, b"target")])

        self.assert_rejected(self.run_checker(), 1, "entry is a symlink")

    def test_encrypted_entry_flag(self):
        self.write_package(valid_entries())
        data = bytearray(self.package.read_bytes())
        for signature, flag_offset in ((b"PK\x03\x04", 6), (b"PK\x01\x02", 8)):
            header = data.index(signature)
            struct.pack_into("<H", data, header + flag_offset, 1)
        self.package.write_bytes(data)

        self.assert_rejected(self.run_checker(), 2, "an entry is encrypted")

    def test_development_files(self):
        for name in ("logs/run.log", "bin/plugin.js.map", "ui/.DS_Store"):
            with self.subTest(name=name):
                self.write_package(valid_entries() + [(FOLDER + name, b"development")])

                self.assert_rejected(self.run_checker(), 1, "development file in the package")

    def test_home_path_in_file(self):
        home_path = "/" + "/".join(("Users", "example", "project")) + "/"
        self.write_package(valid_entries() + [(FOLDER + "data.txt", home_path.encode())])

        self.assert_rejected(self.run_checker(), 1, "home path in:")

    def test_manifest_uuid_mismatch(self):
        self.write_package(valid_entries(uuid="another.plugin"))

        self.assert_rejected(self.run_checker(), 1, "manifest.json names another UUID")

    def test_manifest_version_mismatch(self):
        self.write_package(valid_entries(version="1.2.4.0"))

        self.assert_rejected(self.run_checker("--version", "1.2.3"), 1, "manifest.json Version is not 1.2.3.0")

    def test_unreadable_zip(self):
        self.package.write_bytes(b"not a zip file")

        self.assert_rejected(self.run_checker(), 2, "cannot read the package")


if __name__ == "__main__":
    unittest.main()
