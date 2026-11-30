#!/usr/bin/env python3
"""Check a built .streamDeckPlugin before it is handed out.

The package is a zip file. Rules:

- Every entry sits under the plugin folder (io.github.kosako.herdr-streamdeck.sdPlugin/). No entry name is
  absolute, holds "..", a backslash or a control character, or appears twice.
- No entry is a symlink.
- The files the plugin needs are there: manifest.json, bin/plugin.js, bin/package.json, ui/settings.html, and
  the license files (bin/LICENSE, bin/THIRD_PARTY_NOTICES.txt).
- No development file is there: logs, source maps (.map), .DS_Store.
- The manifest names the plugin's UUID. With --version X.Y.Z, its Version must be X.Y.Z.0.
- No entry holds an absolute path under a home directory (the rule of scripts/check-home-paths.py).

Only entry names are printed, never the content of a file.

usage: python3 -I scripts/check-package.py <package> [--version X.Y.Z]
exit: 0 = ok / 1 = a rule failed / 2 = usage error or unreadable package
"""
import json
import re
import stat
import sys
import zipfile

UUID = "io.github.kosako.herdr-streamdeck"
FOLDER = UUID + ".sdPlugin/"
REQUIRED = [
    "manifest.json",
    "bin/plugin.js",
    "bin/package.json",
    "bin/LICENSE",
    "bin/THIRD_PARTY_NOTICES.txt",
    "ui/settings.html",
]
VERSION = re.compile(r"(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)")
# Kept the same as scripts/check-home-paths.py (python3 -I cannot import a sibling script).
HOME_PATH = re.compile(rb"(?:^|[^A-Za-z0-9._~%-])/(?:Users|home)/[A-Za-z0-9._@+-]+/")


def usage(message):
    print(f"check-package: {message}", file=sys.stderr)
    print("usage: python3 -I scripts/check-package.py <package> [--version X.Y.Z]", file=sys.stderr)
    return 2


def unsafe_name(name):
    if name.startswith("/") or "\\" in name or any(ord(c) < 0x20 or ord(c) == 0x7F for c in name):
        return True
    return ".." in name.split("/")


def development_file(relative):
    parts = relative.rstrip("/").split("/")
    return parts[0] == "logs" or parts[-1] == ".DS_Store" or parts[-1].endswith(".map")


def check(archive, version):
    problems = []
    names = [info.filename for info in archive.infolist()]
    seen = set()
    for info in archive.infolist():
        name = info.filename
        if name in seen:
            problems.append(f"entry appears twice: {name}")
        seen.add(name)
        if unsafe_name(name) or not name.startswith(FOLDER):
            problems.append(f"entry outside the plugin folder: {name!r}")
            continue
        if stat.S_ISLNK(info.external_attr >> 16):
            problems.append(f"entry is a symlink: {name}")
        if development_file(name[len(FOLDER):]):
            problems.append(f"development file in the package: {name}")
        if not info.is_dir() and HOME_PATH.search(archive.read(info)):
            problems.append(f"home path in: {name}")

    for required in REQUIRED:
        if FOLDER + required not in names:
            problems.append(f"missing file: {FOLDER + required}")

    if FOLDER + "manifest.json" in names:
        try:
            manifest = json.loads(archive.read(FOLDER + "manifest.json"))
        except ValueError:
            manifest = None
        if not isinstance(manifest, dict):
            problems.append("manifest.json is not a JSON object")
        else:
            if manifest.get("UUID") != UUID:
                problems.append("manifest.json names another UUID")
            if version is not None and manifest.get("Version") != version + ".0":
                problems.append(f"manifest.json Version is not {version}.0")
    return problems


def main(argv):
    args = argv[1:]
    version = None
    if len(args) == 3 and args[1] == "--version":
        version = args[2]
        if not VERSION.fullmatch(version):
            return usage("--version takes X.Y.Z")
        args = args[:1]
    if len(args) != 1 or args[0].startswith("-"):
        return usage("give one package path")

    try:
        with zipfile.ZipFile(args[0]) as archive:
            problems = check(archive, version)
    except (OSError, zipfile.BadZipFile) as error:
        print(f"check-package: cannot read the package: {type(error).__name__}", file=sys.stderr)
        return 2

    for problem in problems:
        print(f"check-package: {problem}", file=sys.stderr)
    if problems:
        return 1
    print("check-package: ok")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
