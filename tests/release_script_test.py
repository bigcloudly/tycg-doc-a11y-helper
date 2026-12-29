from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock, patch
from scripts.release import ROOT, prepare_release_files, run_cmd

from scripts.release import (
    _atomic_write_utf8, parse_version, is_version_greater, update_manifest_version, update_readme_version
)


class ReleaseTests(unittest.TestCase):
    def test_run_cmd_utf8_env(self):
        with patch("scripts.release.subprocess.run", wraps=subprocess.run) as run:
            output = run_cmd([sys.executable, "-c", "print('中文打包完成')"], ROOT)

        self.assertEqual(output, "中文打包完成")
        env = run.call_args.kwargs["env"]
        self.assertEqual(env["PYTHONIOENCODING"], "utf-8")
        self.assertEqual(env["PYTHONUTF8"], "1")

    def test_changed_original_before_write(self):
        for index in (1, 3):
            with self.subTest(index=index), TemporaryDirectory() as folder:
                manifest = Path(folder) / "manifest.json"
                readme = Path(folder) / "README.md"
                originals = {manifest: b'{"version":"0.1.0"}', readme: "客製化版 **v0.1.0**".encode()}
                for path, content in originals.items():
                    path.write_bytes(content)
                oids = ["oid"] * 4
                oids[index] = "different"
                run = Mock(side_effect=oids)
                with patch("scripts.release._atomic_write_utf8") as write:
                    with self.assertRaisesRegex(ValueError, "^Release files changed$"):
                        prepare_release_files(run, manifest, readme, "0.2.0", False, "", "", "base")
                    write.assert_not_called()
                for path, content in originals.items():
                    self.assertEqual(path.read_bytes(), content)

    def test_atomic_replace_failure(self):
        with TemporaryDirectory() as folder:
            path = Path(folder) / "README.md"
            path.write_bytes(b"original")
            with patch("scripts.release.os.replace", side_effect=OSError):
                with self.assertRaises(OSError):
                    _atomic_write_utf8(path, "updated")
            self.assertEqual(path.read_bytes(), b"original")
            self.assertEqual(list(Path(folder).iterdir()), [path])

    def test_rollback(self):
        for fail in (True, False, "before_write", "branch", "head", "edit", "check_edit", "cancel_edit", "cancel_branch"):
            with self.subTest(fail=fail), TemporaryDirectory() as folder:
                manifest = Path(folder) / "manifest.json"
                readme = Path(folder) / "README.md"
                originals = {manifest: b'{"version":"0.1.0"}\r\n',
                             readme: "客製化版 **v0.1.0**\r\n".encode()}
                for path, content in originals.items():
                    path.write_bytes(content)
                branch = "feature" if fail in ("branch", "cancel_branch") else "main"
                head = "changed" if fail == "head" else "base"
                run = Mock(side_effect=["oid"] * 4 + [branch, head] * 2)
                args = (run, manifest, readme, "0.2.0", False, "", "", "base")
                if fail == "before_write":
                    def edit_after_base_check(*command, **kwargs):
                        if command[-1] == "--show-current":
                            return "main"
                        if command[-1] == "HEAD":
                            return "base"
                        if command[-1] == "base:README.md":
                            originals[manifest] = b'{"version":"0.1.0","external":true}'
                            manifest.write_bytes(originals[manifest])
                        return "oid"

                    run.side_effect = edit_after_base_check
                    with self.assertRaisesRegex(ValueError, "^Release files changed$"):
                        prepare_release_files(*args)
                elif fail == "check_edit":
                    def external_edit(run, plan):
                        originals[manifest] = b'{"version":"0.2.0","external":true}\r\n'
                        manifest.write_bytes(originals[manifest])

                    with patch("scripts.release.check_release", side_effect=external_edit), patch("builtins.input") as prompt:
                        with self.assertRaisesRegex(ValueError, "^Release files changed$"):
                            prepare_release_files(*args)
                        prompt.assert_not_called()
                elif isinstance(fail, str):
                    def confirm(prompt):
                        if fail in ("edit", "cancel_edit"):
                            originals[manifest] = b'{"version":"0.2.0","external":true}\r\n'
                            manifest.write_bytes(originals[manifest])
                        else:
                            originals.update({path: path.read_bytes() for path in originals})
                        return "n" if fail.startswith("cancel_") else "y"

                    error = "files changed" if fail == "edit" else "branch or HEAD changed"
                    with patch("scripts.release.check_release"), patch("builtins.input", side_effect=confirm):
                        if fail.startswith("cancel_"):
                            self.assertIsNone(prepare_release_files(*args))
                        else:
                            with self.assertRaisesRegex(ValueError, error):
                                prepare_release_files(*args)
                    self.assertNotIn(("git", "add", "manifest.json", "README.md"),
                                     [call.args for call in run.call_args_list])
                elif fail:
                    with patch("scripts.release.update_manifest_version", side_effect=OSError):
                        with self.assertRaises(OSError):
                            prepare_release_files(*args)
                else:
                    with patch("scripts.release.check_release"), patch("builtins.input", return_value="n"):
                        self.assertIsNone(prepare_release_files(*args))
                for path, content in originals.items():
                    self.assertEqual(path.read_bytes(), content)

    @patch("scripts.release.check_release")
    def test_release_sha(self, check):
        for case in ("dirty", "same", "valid", "parent", "extra", "manifest.json", "README.md"):
            with self.subTest(case=case), TemporaryDirectory() as folder:
                manifest = Path(folder) / "manifest.json"
                readme = Path(folder) / "README.md"
                manifest.write_bytes(b'{"version":"0.1.0"}')
                readme.write_bytes('客製化版 **v0.1.0**\n'.encode())
                files = (manifest.name, readme.name)
                changes = "" if case == "same" else "\n".join(files)
                run = Mock(side_effect=[
                    "oid", "oid", "oid", "oid", "main", "base", "other" if case == "dirty" else "",
                    "", "", changes, "oid", "oid", "oid", "oid", "", "new", "wrong" if case == "parent" else "base",
                    "extra" if case == "extra" else changes,
                    *("wrong" if case == path.name and index == 0 else "oid"
                      for path in (manifest, readme) for index in range(2)), "main", "new"
                ])
                args = (run, manifest, readme, "0.1.0", True, "release", "", "base")
                if case == "dirty":
                    with self.assertRaisesRegex(ValueError, "Unexpected staged files"):
                        prepare_release_files(*args)
                    self.assertFalse(any(call.args[:2] == ("git", "add") for call in run.call_args_list))
                elif case in ("same", "valid"):
                    self.assertEqual(prepare_release_files(*args), "base" if case == "same" else "new")
                    if case == "valid":
                        run.assert_any_call("git", "rev-parse", "new^")
                        run.assert_any_call("git", "diff-tree", "--no-commit-id", "--name-only", "-r", "new")
                        for name in files:
                            run.assert_any_call("git", "hash-object", f"--path={name}", "--stdin",
                                                input_bytes=(Path(folder) / name).read_bytes())
                            run.assert_any_call("git", "rev-parse", f"new:{name}")
                else:
                    with self.assertRaisesRegex(ValueError, "Unexpected release commit"):
                        prepare_release_files(*args)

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
