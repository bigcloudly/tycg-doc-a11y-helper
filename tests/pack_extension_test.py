import json
import os
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import Mock, patch

from scripts.pack_extension import _validate_resource, build_zip, collect_package_files


class PackExtensionTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.manifest = {
            "manifest_version": 3,
            "name": "測試",
            "version": "0.1",
            "background": {"service_worker": "src/main.js"},
            "icons": {"16": "icons/icon.png"},
        }
        for name in ("src/main.js", "icons/icon.png", "LICENSE"):
            self.create_file(name)

    def create_file(self, name):
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.touch()

    def build(self, **changes):
        manifest = self.manifest | changes
        (self.root / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
        return build_zip(self.root)

    def test_package(self):
        for name in (
            ".git/config", "tests/test.py", "helper/tool.py", "README.md",
            "icons/.DS_Store", "icons/Thumbs.db", "src/__pycache__/a.pyc",
            "src/.hidden", "src/.private/a.js", "src/a.pyc", "src/a.pyo", "src/a.log",
        ):
            self.create_file(name)
        output, count, size = self.build()
        self.assertEqual(output, self.root / "release/tycg-doc-a11y-helper-v0.1.zip")
        self.assertEqual(size, output.stat().st_size)
        with zipfile.ZipFile(output) as archive:
            expected = ["LICENSE", "icons/icon.png", "manifest.json", "src/main.js"]
            self.assertEqual(archive.namelist(), expected)
            self.assertEqual(count, len(expected))

    def test_extension_allowlist(self):
        excluded = ("src/config.local.json", "src/backup.zip", "icons/icon.png.bak")
        for name in excluded:
            self.create_file(name)
        output, _, _ = self.build()
        with zipfile.ZipFile(output) as archive:
            for name in excluded:
                self.assertNotIn(name, archive.namelist())

    def test_hard_link_rejection(self):
        try:
            os.link(self.root / "src/main.js", self.root / "src/linked.js")
        except (NotImplementedError, OSError) as exc:
            self.skipTest(f"Hard links unavailable: {exc}")
        with self.assertRaisesRegex(ValueError, "Hard link not allowed"):
            self.build()

    def test_manifest_version(self):
        with self.assertRaises(ValueError):
            self.build(manifest_version=1)

    def test_version(self):
        for version in ("0", "0.0", "01.2", "1.02", "0.1-beta", "70000.0", "1.2.3.4.5"):
            with self.subTest(version=version), self.assertRaises(ValueError):
                self.build(version=version)

    def test_resource_allowlist(self):
        self.create_file("options.html")
        self.create_file("src/options.html")
        for resource in ("options.html", "src/*.html"):
            with self.subTest(resource=resource), self.assertRaises(ValueError):
                self.build(options_page=resource)
        self.build(web_accessible_resources=[{"resources": ["src/*.html"]}])
        with self.assertRaises(ValueError):
            self.build(web_accessible_resources=[{"resources": ["src/*.css"]}])

    def test_invalid_output_preserves_file(self):
        self.build()
        for name, error in (
            ("README.md", "Output path must end with .zip"),
            ("fake.zip", "Refusing to overwrite non-zip file"),
        ):
            output = self.root / name
            output.write_bytes(b"not a zip")
            with self.subTest(name=name):
                with self.assertRaisesRegex(ValueError, error):
                    build_zip(self.root, output)
                self.assertEqual(output.read_bytes(), b"not a zip")

    def test_backslash_resource(self):
        for resource in (r"src\main.js", r"src\*.js"):
            with self.subTest(resource=resource):
                with self.assertRaisesRegex(ValueError, "Unsafe resource"):
                    _validate_resource(resource, {"src/main.js"}, allow_wildcard=True)

    def test_non_package_zip_preserves_file(self):
        package, _, _ = self.build()
        prepended = self.root / "prepended.zip"
        prepended.write_bytes(b"prefix" + package.read_bytes())
        ordinary = self.root / "ordinary.zip"
        with zipfile.ZipFile(ordinary, "w") as archive:
            archive.writestr("data.txt", "original")
        for output in (prepended, ordinary):
            with self.subTest(output=output):
                before = output.read_bytes()
                with self.assertRaisesRegex(ValueError, "Refusing to overwrite"):
                    build_zip(self.root, output)
                self.assertEqual(output.read_bytes(), before)

    def test_backslash_filename(self):
        name = r"..\secret.js"
        if os.name == "nt":
            entry = Mock()
            entry.name = name
            reader = patch.object(Path, "iterdir", return_value=iter([entry]))
            with reader, self.assertRaisesRegex(ValueError, "Unsafe filename"):
                collect_package_files(self.root)
        else:
            self.create_file("src/" + name)
            with self.assertRaisesRegex(ValueError, "Unsafe filename"):
                collect_package_files(self.root)

    def test_atomic_replace(self):
        output, _, _ = self.build()
        before = output.read_bytes()
        with patch("scripts.pack_extension.os.replace", side_effect=OSError("failed")) as replace:
            with self.assertRaisesRegex(OSError, "failed"):
                self.build()
            source, destination = replace.call_args.args
            self.assertEqual(source.parent, output.parent)
            self.assertEqual(source.suffix, ".tmp")
            self.assertEqual(destination, output)
        self.assertEqual(output.read_bytes(), before)
        self.assertFalse(list(output.parent.glob(".pack-*.tmp")))
        self.build()
        self.assertTrue(zipfile.is_zipfile(output))
        self.assertFalse(list(output.parent.glob(".pack-*.tmp")))

    def test_junction_rejection(self):
        output, _, _ = self.build()
        for blocked in (self.root / "src", self.root / "src/main.js", output.parent, output):
            with self.subTest(path=blocked), patch.object(
                Path, "is_junction", lambda path: path == blocked, create=True
            ):
                with self.assertRaises(ValueError):
                    self.build()
                with self.assertRaises(ValueError):
                    build_zip(self.root, output)

    def test_output_ancestor_junction_rejection(self):
        self.build()
        ancestor = self.root.resolve() / "custom"
        ancestor.mkdir()
        output = ancestor / "nested" / "package.zip"
        with patch.object(Path, "is_junction", lambda path: path == ancestor, create=True):
            with self.assertRaisesRegex(ValueError, "junction"):
                build_zip(self.root, output)
        self.assertFalse(output.parent.exists())

    def test_symlink_rejection(self):
        output, _, _ = self.build()
        target = self.root / "src/main.js"
        link = self.root / "src/link.js"
        try:
            link.symlink_to(target)
        except OSError as error:
            if getattr(error, "winerror", None) in (5, 1314):
                self.skipTest("Windows symlink permission unavailable")
            raise
        with self.assertRaises(ValueError):
            self.build()
        link.unlink()
        output.unlink()
        output.symlink_to(target)
        with self.assertRaises(ValueError):
            self.build()
        with self.assertRaises(ValueError):
            build_zip(self.root, output)

    def test_missing_file(self):
        with self.assertRaises(ValueError):
            self.build(options_page="src/missing.html")

    def test_traversal(self):
        for resource in ("../secret.js", "../*.js", r"..\secret.js"):
            with self.subTest(resource=resource), self.assertRaises(ValueError):
                self.build(web_accessible_resources=[{"resources": [resource]}])
