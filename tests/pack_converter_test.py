import hashlib
import json
import stat
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch

from scripts import pack_converter as pack


class ConverterTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.source = self.root / "source.zip"
        self.output = self.root / "release/Guangming-Converter-v0.2.0-windows-x64.zip"
        manifest = {"name": "測試助手", "version": "0.2.0"}
        (self.root / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
        for filename in pack.PROJECT_FILES:
            path = self.root / filename
            path.parent.mkdir(exist_ok=True)
            path.write_bytes(b"new")
        self.make_source()

    def make_source(self, prefix="", missing=False, extra=None):
        with zipfile.ZipFile(self.source, "w") as archive:
            if not missing:
                archive.writestr(prefix + "converter/program/soffice.exe", b"office")
            archive.writestr(prefix + "runtime/python.exe", b"python")
            archive.writestr(prefix + "helper/start-helper.ps1", b"old")
            if extra:
                archive.writestr(extra, b"unsafe")
        if extra == "runtime\\evil":
            # Windows normalizes separators when writing a ZipInfo.
            data = self.source.read_bytes()
            self.source.write_bytes(data.replace(b"runtime/evil", b"runtime\\evil"))

    def test_source_directory_priority(self):
        legacy = self.root / "青溪版本機轉檔助手" / "legacy.zip"
        legacy.parent.mkdir()
        legacy.write_bytes(self.source.read_bytes())
        self.assertEqual(pack.find_source_zip(self.root), legacy)

        current = self.root / "本機轉檔助手來源" / "current.zip"
        current.parent.mkdir()
        with self.assertRaises(ValueError):
            pack.find_source_zip(self.root)
        current.write_bytes(self.source.read_bytes())
        self.assertEqual(pack.find_source_zip(self.root), current)

    def test_protected_source_paths(self):
        for folder in (pack.SOURCE_DIR, pack.LEGACY_SOURCE_DIR):
            with self.subTest(folder=folder):
                output = self.root / folder / "nested" / "output.zip"
                with self.assertRaisesRegex(ValueError, "Protected source path"):
                    pack.build_converter_zip(self.root, self.source, output)

    def test_package(self):
        for prefix in ("Qingxi-Converter-0.10.48/", ""):
            with self.subTest(prefix=prefix):
                self.make_source(prefix)
                self.assertEqual(pack.build_converter_zip(self.root, self.source), self.output)
                base = "Guangming-Converter-v0.2.0/"
                with zipfile.ZipFile(self.output) as archive:
                    self.assertTrue(all(name.startswith(base) for name in archive.namelist()))
                    for filename in pack.PROJECT_FILES:
                        self.assertEqual(archive.read(base + filename), b"new")
                    self.assertEqual(archive.read(base + "converter/program/soffice.exe"), b"office")
                    self.assertEqual(archive.read(base + "runtime/python.exe"), b"python")
                    for filename, action in pack.COMMANDS.items():
                        command = archive.read(base + filename)
                        self.assertIn(f"-Action {action}\r\n".encode(), command)
                        self.assertNotIn(b"\n", command.replace(b"\r\n", b""))
                    guide = archive.read(base + "使用說明.txt").decode()
                    self.assertIn("測試助手 本機轉檔助手 v0.2.0\r\n", guide)
                digest = hashlib.sha256(self.output.read_bytes()).hexdigest()
                expected = f"{digest}  {self.output.name}\n".encode()
                self.assertEqual(self.output.with_suffix(".zip.sha256").read_bytes(), expected)

    def test_invalid_sources(self):
        link = zipfile.ZipInfo("runtime/link")
        link.external_attr = stat.S_IFLNK << 16
        for extra in (None, "../evil.txt", "/evil", "runtime\\evil", link,
                      "runtime/.. /evil.cmd", "runtime/python.exe:ads",
                      "runtime/PYTHON.EXE", "runtime/PYTHON.EXE/b", "runtime/CON.txt",
                      "runtime/COM\u00b9.txt"):
            with self.subTest(extra=extra):
                self.make_source(missing=extra is None, extra=extra)
                with self.assertRaises(ValueError):
                    pack.build_converter_zip(self.root, self.source)
                self.assertFalse(self.output.exists())

    def test_source_sha256(self):
        digest = hashlib.sha256(self.source.read_bytes()).hexdigest()
        for invalid in ("0" * 64, "g" * 64, digest[:-1]):
            with self.assertRaises(ValueError):
                pack.build_converter_zip(self.root, self.source, source_sha256=invalid)
            self.assertFalse(self.output.exists())
        pack.build_converter_zip(self.root, self.source, source_sha256=digest.upper())
        self.assertTrue(self.output.exists())

    def test_checksum_replace_failure(self):
        pack.build_converter_zip(self.root, self.source)
        checksum = self.output.with_suffix(".zip.sha256")
        originals = {path: path.read_bytes() for path in (self.output, checksum)}
        self.make_source(extra="runtime/new.txt")
        replace = pack.os.replace

        def fail_checksum(source, target):
            if target == checksum:
                raise PermissionError("checksum locked")
            replace(source, target)

        with patch.object(pack.os, "replace", side_effect=fail_checksum):
            with self.assertRaises(PermissionError):
                pack.build_converter_zip(self.root, self.source)
        self.assertEqual({path: path.read_bytes() for path in self.output.parent.iterdir()}, originals)

    def test_safe_output(self):
        for name in ("file.txt", "file.zip"):
            path = self.root / name
            path.write_bytes(b"original")
            with self.assertRaises(ValueError):
                pack.build_converter_zip(self.root, self.source, path)
            self.assertEqual(path.read_bytes(), b"original")

    def test_preserve_invalid_checksum(self):
        pack.build_converter_zip(self.root, self.source)
        original = self.output.read_bytes()
        checksum = self.output.with_suffix(".zip.sha256")
        checksum.write_bytes(b"original")
        with self.assertRaises(ValueError):
            pack.build_converter_zip(self.root, self.source)
        self.assertEqual(checksum.read_bytes(), b"original")
        self.assertEqual(self.output.read_bytes(), original)

    def test_dry_run(self):
        args = ["--root", str(self.root), "--source-zip", str(self.source), "--dry-run"]
        self.assertEqual(pack.main(args), 0)
        self.assertFalse(self.output.parent.exists())
