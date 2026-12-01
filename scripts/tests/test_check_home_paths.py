"""Exercise the home path checker through the same CLI used by CI."""

import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path


CHECKER = Path(__file__).resolve().parents[1] / "check-home-paths.py"


class CheckHomePathsTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.repository = Path(temporary.name)
        subprocess.run(["git", "init", "-q"], cwd=self.repository, check=True)

    def add_files(self):
        subprocess.run(["git", "add", "--all"], cwd=self.repository, check=True)

    def run_checker(self):
        return subprocess.run(
            [sys.executable, "-I", str(CHECKER)],
            cwd=self.repository,
            capture_output=True,
            text=True,
            check=False,
        )

    def assert_detected(self, result, file, lines):
        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertEqual(result.stderr, "")
        reports = result.stdout.splitlines()
        self.assertEqual(len(reports), len(lines))
        for number, report in zip(lines, reports, strict=True):
            self.assertTrue(report.startswith(f"::error file={file},line={number}::"), report)

    def test_detects_mac_linux_and_url_paths(self):
        mac_path = "/" + "/".join(("Users", "example", "project")) + "/"
        linux_path = "/" + "/".join(("home", "example", "project")) + "/"
        (self.repository / "paths.txt").write_text(
            f"{mac_path}\n{linux_path}\nhttps://example.test/?next={linux_path}\n"
        )
        self.add_files()

        result = self.run_checker()

        self.assert_detected(result, "paths.txt", (1, 2, 3))
        self.assertNotIn(mac_path, result.stdout)
        self.assertNotIn(linux_path, result.stdout)

    def test_allows_placeholders_encoded_urls_and_other_paths(self):
        (self.repository / "allowed.txt").write_text(
            "/Users/<名前>/project/\n"
            "https://example.test/?next=%2Fhome%2Fexample%2Fproject%2F\n"
            "/opt/shared/project/\n"
        )
        self.add_files()

        result = self.run_checker()

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout, "")
        self.assertEqual(result.stderr, "")

    def test_reads_binary_files(self):
        home_path = "/" + "/".join(("Users", "example", "project")) + "/"
        (self.repository / "data.bin").write_bytes(b"\x00" + home_path.encode() + b"\xff")
        self.add_files()

        result = self.run_checker()

        self.assert_detected(result, "data.bin", (1,))
        self.assertNotIn(home_path, result.stdout)

    def test_checks_symlink_target(self):
        home_path = "/" + "/".join(("home", "example", "project")) + "/"
        os.symlink(home_path, self.repository / "home-link")
        os.symlink("/opt/shared/project/", self.repository / "other-link")
        self.add_files()

        result = self.run_checker()

        self.assert_detected(result, "home-link", (1,))
        self.assertNotIn(home_path, result.stdout)

    def test_ignores_untracked_files(self):
        home_path = "/" + "/".join(("Users", "example", "project")) + "/"
        (self.repository / "tracked.txt").write_text("safe\n")
        self.add_files()
        (self.repository / "untracked.txt").write_text(home_path)

        result = self.run_checker()

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout, "")
        self.assertEqual(result.stderr, "")


if __name__ == "__main__":
    unittest.main()
