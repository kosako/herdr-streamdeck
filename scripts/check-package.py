#!/usr/bin/env python3
"""Check a built .streamDeckPlugin before it is handed out.

The package is a zip file. Rules:

- Every entry sits under the plugin folder (io.github.kosako.herdr-streamdeck.sdPlugin/). No entry name is
  absolute or holds an empty, "." or ".." segment, a backslash or a control character.
- No two entries land on the same file. Names are compared with case folded, as macOS does by default.
- No entry is a symlink.
- The files the plugin needs are there: manifest.json, bin/plugin.js, bin/package.json,
  ui/settings.html, ui/settings.js, and the license files (bin/LICENSE, bin/THIRD_PARTY_NOTICES.txt).
- No development file is there: logs, source maps (.map), .DS_Store. Names are compared with case folded.
- The manifest names the plugin's UUID. With --version X.Y.Z, its Version must be X.Y.Z.0.
- No entry holds an absolute path under a home directory (the rule of scripts/check-home-paths.py).

Only entry names are printed, never the content of a file.

usage: python3 -I scripts/check-package.py <package> [--version X.Y.Z]
exit: 0 = ok / 1 = a rule failed / 2 = usage error, or a package or entry that cannot be read (an encrypted entry
      counts as one)
"""
import json
import re
import stat
import sys
import zipfile
import zlib

UUID = "io.github.kosako.herdr-streamdeck"
FOLDER = UUID + ".sdPlugin/"
REQUIRED = [
    "manifest.json",
    "bin/plugin.js",
    "bin/package.json",
    "bin/LICENSE",
    "bin/THIRD_PARTY_NOTICES.txt",
    "ui/settings.html",
    "ui/settings.js",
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
    # Only a directory entry may end with "/". An empty, "." or ".." segment would let two names land on the
    # same file (bin/./plugin.js and bin/plugin.js), or outside the folder.
    segments = (name[:-1] if name.endswith("/") else name).split("/")
    return any(segment in ("", ".", "..") for segment in segments)


def development_file(relative):
    parts = relative.rstrip("/").casefold().split("/")
    return parts[0] == "logs" or parts[-1] == ".ds_store" or parts[-1].endswith(".map")


def check(archive, version):
    problems = []
    names = [info.filename for info in archive.infolist()]
    seen = set()
    for info in archive.infolist():
        name = info.filename
        # macOS folds case by default, so names that differ only in case land on the same file.
        key = name.rstrip("/").casefold()
        if key in seen:
            problems.append(f"entry appears twice: {name}")
        seen.add(key)
        if unsafe_name(name) or not name.startswith(FOLDER):
            problems.append(f"entry with an unsafe name or outside the plugin folder: {name!r}")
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
            # The check reads every entry, so an encrypted one cannot be read: say so before any rule runs.
            if any(info.flag_bits & 0x1 for info in archive.infolist()):
                print("check-package: cannot read the package: an entry is encrypted", file=sys.stderr)
                return 2
            problems = check(archive, version)
    # zipfile raises RuntimeError for an encrypted entry, NotImplementedError for an unknown compression,
    # and zlib.error or EOFError for broken data.
    except (OSError, EOFError, RuntimeError, NotImplementedError, zlib.error, zipfile.BadZipFile, zipfile.LargeZipFile) as error:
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
