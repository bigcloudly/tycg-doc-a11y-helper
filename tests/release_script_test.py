from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from scripts.release import (
    parse_version, is_version_greater, update_manifest_version, update_readme_version
)


class ReleaseTests(unittest.TestCase):
    def test_parse_version(self):
        self.assertEqual(parse_version("0.2.65535"), (0, 2, 65535))
        for value in ("1.2", "1.2.3.4", "01.2.3", "0.00.0", "1.2.65536", "-1.2.3", "1.2.3\n"):
            with self.subTest(value=value), self.assertRaises(ValueError):
                parse_version(value)

    def test_compare(self):
        self.assertTrue(is_version_greater("1.10.0", "1.9.9"))
        self.assertFalse(is_version_greater("1.0.0", "1.0.0"))
        self.assertFalse(is_version_greater("0.9.9", "1.0.0"))

    def test_updates(self):
        with TemporaryDirectory() as folder:
            path = Path(folder) / "sample"
            for update, source in (
                (update_manifest_version, '{"manifest_version":3, "version": "0.1.0"}\n'),
                (update_readme_version, "客製化版 **v0.1.0**\n")
            ):
                path.write_bytes(source.encode("utf-8-sig"))
                update(path, "0.2.0")
                self.assertEqual(path.read_bytes(), source.replace("0.1.0", "0.2.0").encode())
            path.write_bytes(b"missing")
            with self.assertRaises(ValueError):
                update_readme_version(path, "0.2.0")
