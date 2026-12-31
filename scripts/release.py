import argparse
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]


def parse_version(version):
    if not isinstance(version, str) or not re.fullmatch(
        r"(?:0|[1-9][0-9]{0,4})(?:\.(?:0|[1-9][0-9]{0,4})){2}", version
    ):
        raise ValueError("版本格式須為 X.Y.Z")
    parts = tuple(map(int, version.split(".")))
    if max(parts) > 65535:
        raise ValueError("版本各段上限為 65535")
    return parts


def is_version_greater(new_ver, current_ver):
    return parse_version(new_ver) > parse_version(current_ver)


def _atomic_write_utf8(path, content):
    path = Path(path)
    tmp_path = None
    try:
        with tempfile.NamedTemporaryFile(mode="wb", dir=path.parent, delete=False) as tmp:
            tmp_path = Path(tmp.name)
            tmp.write(content.encode("utf-8"))
        os.replace(tmp_path, path)
    except BaseException:
        if tmp_path is not None:
            tmp_path.unlink(missing_ok=True)
        raise


def update_manifest_version(manifest_path, new_version, expected_bytes=None):
    parse_version(new_version)
    path = Path(manifest_path)
    source = (path.read_bytes() if expected_bytes is None else expected_bytes).decode("utf-8-sig")
    current = json.loads(source)["version"]
    pattern = r'("version"\s*:\s*")' + re.escape(current) + '"'
    updated, count = re.subn(pattern, lambda m: m[1] + new_version + '"', source)
    if count != 1 or json.loads(updated)["version"] != new_version:
        raise ValueError("無法唯一識別 manifest 版本")
    updated = updated.replace("\r\n", "\n")
    updated_bytes = updated.encode("utf-8")
    if expected_bytes is not None and path.read_bytes() != expected_bytes:
        raise ValueError("Release files changed")
    _atomic_write_utf8(path, updated)
    return updated_bytes


def update_readme_version(readme_path, new_version, expected_bytes=None):
    parse_version(new_version)
    path = Path(readme_path)
    source = (path.read_bytes() if expected_bytes is None else expected_bytes).decode("utf-8-sig")
    updated, count = re.subn(
        r"客製化版 \*\*v[0-9]+\.[0-9]+\.[0-9]+\*\*",
        f"客製化版 **v{new_version}**", source
    )
    if not count:
        raise ValueError("README.md 缺少版本標記")
    updated = updated.replace("\r\n", "\n")
    updated_bytes = updated.encode("utf-8")
    if expected_bytes is not None and path.read_bytes() != expected_bytes:
        raise ValueError("Release files changed")
    _atomic_write_utf8(path, updated)
    return updated_bytes


def run_cmd(args, cwd, input_bytes=None):
    env = {**os.environ, "PYTHONUTF8": "1", "PYTHONIOENCODING": "utf-8"}
    return subprocess.run(args, cwd=cwd, input=input_bytes, shell=False, check=True,
                          stdout=subprocess.PIPE, env=env).stdout.decode("utf-8").strip()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("new_version", nargs="?", default=os.environ.get("RELEASE_VERSION"))
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--yes", action="store_true")
    parser.add_argument("--allow-same", action="store_true")
    args = parser.parse_args()
    version = args.new_version
    parse_version(version)
    tag = f"v{version}"

    def run(*command, input_bytes=None):
        return run_cmd(list(command), ROOT, input_bytes=input_bytes)

    if run("git", "branch", "--show-current") != "main" or run("git", "status", "--porcelain"):
        raise ValueError("請先切換至乾淨的 main")
    base_sha = run("git", "rev-parse", "HEAD")
    remote = run("git", "ls-remote", "--heads", "origin", "refs/heads/main")
    if remote != base_sha + "\trefs/heads/main":
        raise ValueError("請先同步 main 與 origin/main")
    manifest = ROOT / "manifest.json"
    readme = ROOT / "README.md"
    current = json.loads(manifest.read_text(encoding="utf-8-sig"))["version"]
    if not is_version_greater(version, current) and not (args.allow_same and version == current):
        raise ValueError("版本須高於目前版本，同版補發請加 --allow-same")
    if run("git", "tag", "-l", tag) or run("git", "ls-remote", "--tags", "origin", f"refs/tags/{tag}"):
        raise ValueError(f"標籤已存在 {tag}")

    message = f"chore: 發佈 {tag}"
    plan = f"Commit {message}\nTag {tag}\nPush origin main {tag}"
    if args.dry_run:
        print(f"{current} → {version}\n更新 manifest.json 與 README.md，檢查 JS、執行測試並打包")
        print(plan)
        return

    release_sha = prepare_release_files(run, manifest, readme, version, args.yes, message, plan, base_sha)
    if not release_sha:
        return
    tag_ref = f"refs/tags/{tag}"
    run("git", "tag", "-a", tag, release_sha, "-m", f"Release {tag}")
    tag_oid = run("git", "rev-parse", tag_ref)
    if (run("git", "rev-parse", "refs/heads/main") != release_sha
            or run("git", "rev-parse", f"{tag_oid}^{{commit}}") != release_sha):
        raise ValueError("Release refs changed")
    run("git", "push", "--atomic", "origin", f"{release_sha}:refs/heads/main",
        f"{tag_oid}:{tag_ref}")


def git_blob_oid(run, name, data):
    return run("git", "hash-object", f"--path={name}", "--stdin", input_bytes=data)


def prepare_release_files(run, manifest, readme, version, yes, message, plan, base_sha):
    originals = {path: path.read_bytes() for path in (manifest, readme)}
    files = ["manifest.json", "README.md"]
    for name, path in zip(files, (manifest, readme)):
        if git_blob_oid(run, name, originals[path]) != run("git", "rev-parse", f"{base_sha}:{name}"):
            raise ValueError("Release files changed")
    written = {}
    staged = committed = False
    try:
        written[readme] = update_readme_version(readme, version, originals[readme])
        written[manifest] = update_manifest_version(manifest, version, originals[manifest])
        check_release(run, plan)
        if {path: path.read_bytes() for path in (manifest, readme)} != written:
            raise ValueError("Release files changed")
        if not yes and input("確認發佈請輸入 y ").strip() != "y":
            return None
        if (run("git", "branch", "--show-current") != "main"
                or run("git", "rev-parse", "HEAD") != base_sha):
            raise ValueError("Release branch or HEAD changed")
        if {path: path.read_bytes() for path in (manifest, readme)} != written:
            raise ValueError("Release files changed")
        if run("git", "diff", "--cached", "--name-only"):
            raise ValueError("Unexpected staged files")
        run("git", "add", *files)
        staged = True
        run("git", "diff", "--cached", "--check")
        changes = set(run("git", "diff", "--cached", "--name-only").splitlines())
        if not changes.issubset(files):
            raise ValueError("Unexpected staged files")
        if any(run("git", "rev-parse", f":{name}") != git_blob_oid(run, name, written[path])
               for name, path in zip(files, (manifest, readme))):
            raise ValueError("Unexpected staged files")
        if not changes:
            committed = True
            return base_sha
        run("git", "commit", "-m", message, "--", *files)
        release_sha = run("git", "rev-parse", "HEAD")
        paths = zip(files, (manifest, readme))
        if (run("git", "rev-parse", f"{release_sha}^") != base_sha
                or not set(run("git", "diff-tree", "--no-commit-id", "--name-only",
                               "-r", release_sha).splitlines()).issubset(files)
                or any(run("git", "rev-parse", f"{release_sha}:{name}") != git_blob_oid(run, name, written[path])
                       for name, path in paths)):
            raise ValueError("Unexpected release commit")
        committed = True
        return release_sha
    finally:
        if not committed:
            try:
                can_rollback = (run("git", "branch", "--show-current") == "main"
                                and run("git", "rev-parse", "HEAD") == base_sha)
            except (ValueError, OSError, subprocess.CalledProcessError):
                can_rollback = False
            if can_rollback:
                for path, expected_bytes in written.items():
                    if path.read_bytes() == expected_bytes:
                        path.write_bytes(originals[path])
                if staged:
                    for name, path in zip(files, (manifest, readme)):
                        if run("git", "rev-parse", f":{name}") == git_blob_oid(run, name, written[path]):
                            run("git", "restore", "--staged", "--", name)


def check_release(run, plan):
    for file in sorted((ROOT / "src").glob("*.js")):
        run("node", "--check", str(file))
    run("node", "--check", "scripts/cws-publish.cjs")
    run("node", "--test", "tests/attachment-title-js.test.cjs",
        "tests/announcement-background.test.cjs", "tests/school-site-settings.test.cjs", "tests/archive.test.cjs",
        "tests/attachments.test.cjs", "tests/monica.test.cjs", "tests/gmail.test.cjs",
        "tests/archive-pager.test.cjs", "tests/version-check.test.cjs", "tests/cws-publish.test.cjs",
        "tests/on-installed.test.cjs", "tests/archive-select-all.test.cjs")
    run(sys.executable, "-m", "unittest", "discover", "-s", "tests", "-p", "*_test.py", "-v")
    print(run(sys.executable, "scripts/pack_extension.py"))
    print(run("git", "diff", "--stat"))
    print(plan)


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, subprocess.CalledProcessError, EOFError) as error:
        print(error, file=sys.stderr)
        sys.exit(1)
