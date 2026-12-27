"""Build a Chrome Web Store archive using only the extension files."""

import argparse
import json
import os
import re
import stat
import tempfile
import time
import zipfile
from pathlib import Path, PureWindowsPath

ALLOWED_EXTENSIONS = {".css", ".gz", ".html", ".js", ".png", ".txt"}


def _reject_link(path):
    if path.is_symlink() or getattr(path, "is_junction", lambda: False)():
        raise ValueError(f"Symbolic link or junction: {path}")


def _inside(root, path):
    resolved = path.resolve(strict=True)
    if resolved == root or not resolved.is_relative_to(root):
        raise ValueError(f"Path outside extension: {path}")
    return resolved


def _resources(manifest):
    action = manifest.get("action", {})
    for icons in (manifest.get("icons", {}), action.get("default_icon", {})):
        if isinstance(icons, dict):
            yield from icons.values()
        else:
            yield icons
    for section, key in (
        (action, "default_popup"),
        (manifest, "options_page"),
        (manifest.get("options_ui", {}), "page"),
        (manifest.get("background", {}), "service_worker"),
    ):
        if key in section:
            yield section[key]
    for script in manifest.get("content_scripts", []):
        yield from script.get("js", [])
        yield from script.get("css", [])


def _validate_resource(resource, names, allow_wildcard=False):
    if not isinstance(resource, str) or not resource:
        raise ValueError("Invalid resource path")
    windows = PureWindowsPath(resource)
    if "\\" in resource or windows.anchor or ".." in windows.parts:
        raise ValueError(f"Unsafe resource: {resource}")
    if "*" in resource:
        if allow_wildcard:
            pattern = re.escape(resource).replace(r"\*", ".*")
            if any(re.fullmatch(pattern, name) for name in names):
                return
    elif resource in names:
        return
    raise ValueError(f"Invalid or missing resource: {resource}")


def _read_regular_file(root, path):
    if not path.is_relative_to(root) or ".." in path.parts:
        raise ValueError(f"Path outside extension: {path}")
    for part in (*reversed(path.parents), path):
        if part.is_relative_to(root):
            _reject_link(part)
    flags = os.O_RDONLY | getattr(os, "O_BINARY", 0) | getattr(os, "O_NOFOLLOW", 0)
    fd = os.open(path, flags)
    try:
        st = os.fstat(fd)
        if not stat.S_ISREG(st.st_mode):
            raise ValueError(f"Not a regular file: {path}")
        if st.st_nlink > 1:
            raise ValueError(f"Hard link not allowed: {path}")
        stream = os.fdopen(fd, "rb")
    except BaseException:
        os.close(fd)
        raise
    with stream:
        return stream.read()


def validate_manifest(root_dir, files=None, *, manifest_data=None):
    root = Path(root_dir).resolve()
    if manifest_data is None:
        manifest_data = _read_regular_file(root, root / "manifest.json")
    manifest = json.loads(manifest_data.decode("utf-8"))
    if manifest.get("manifest_version") != 3:
        raise ValueError("Expected manifest_version 3")
    name = manifest.get("name")
    if not isinstance(name, str) or not name.strip():
        raise ValueError("Invalid name")
    version = manifest.get("version")
    if (not isinstance(version, str)
            or not re.fullmatch(r"(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){0,3}", version, re.ASCII)
            or not any(part != "0" for part in version.split("."))
            or any(int(part) > 65535 for part in version.split("."))):
        raise ValueError("Invalid version")

    if files is None:
        files = collect_package_files(root)
    names = {name for _, name in files}
    if "manifest.json" not in names:
        raise ValueError("Missing manifest.json")
    for resource in _resources(manifest):
        _validate_resource(resource, names)
    for group in manifest.get("web_accessible_resources", []):
        for resource in group.get("resources", []):
            _validate_resource(resource, names, allow_wildcard=True)
    return manifest


def collect_package_files(root_dir):
    root = Path(root_dir).resolve()
    files = []

    def visit(path, ancestors):
        name = path.name
        if "\\" in name:
            raise ValueError(f"Unsafe filename: {path}")
        _reject_link(path)
        if name.startswith(".") or name.lower() in {"__pycache__", "thumbs.db"}:
            return
        target = _inside(root, path)
        if target.is_dir():
            if target in ancestors:
                raise ValueError(f"Directory cycle: {path}")
            for child in path.iterdir():
                visit(child, ancestors | {target})
        elif target.is_file() and (path.parent == root or path.suffix.lower() in ALLOWED_EXTENSIONS):
            files.append((path, path.relative_to(root).as_posix()))

    for name in ("manifest.json", "LICENSE", "src", "icons"):
        path = root / name
        _reject_link(path)
        if path.is_file() if name in ("manifest.json", "LICENSE") else path.is_dir():
            visit(path, set())
    return sorted(files, key=lambda item: item[1])


def _output(root, version, output_path):
    if output_path is not None:
        return Path(output_path).absolute()
    return root / "release" / f"tycg-doc-a11y-helper-v{version}.zip"


def build_zip(root_dir, output_path=None):
    return _build_zip(root_dir, output_path)[:3]


def _is_existing_package_zip(path):
    with path.open("rb") as stream:
        if stream.read(4) not in (b"PK\x03\x04", b"PK\x05\x06"):
            return False
    try:
        with zipfile.ZipFile(path) as archive:
            return "manifest.json" in archive.namelist()
    except zipfile.BadZipFile:
        return False


def _build_zip(root_dir, output_path):
    root = Path(root_dir).resolve()
    files = collect_package_files(root)
    manifest_data = _read_regular_file(root, root / "manifest.json")
    version = validate_manifest(root, files, manifest_data=manifest_data)["version"]
    output = _output(root, version, output_path)
    if output.suffix.lower() != ".zip":
        raise ValueError("Output path must end with .zip")
    for path in (*reversed(output.parents), output):
        _reject_link(path)
    if output.exists() and not (output.is_file() and _is_existing_package_zip(output)):
        raise ValueError("Refusing to overwrite non-zip file")
    resolved = output.resolve()
    if output_path is None:
        release = root / "release"
        if resolved == release or not resolved.is_relative_to(release):
            raise ValueError(f"Output outside release: {output}")
    if any(path == resolved for path, _ in files):
        raise ValueError("Output would overwrite a package file")
    output.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = None
    try:
        with tempfile.NamedTemporaryFile(
            dir=output.parent, prefix=".pack-", suffix=".tmp", delete=False
        ) as temporary:
            tmp_path = Path(temporary.name)
            timestamp = time.localtime()[:6]
            with zipfile.ZipFile(temporary, "w", zipfile.ZIP_DEFLATED) as archive:
                for path, arcname in files:
                    data = manifest_data if arcname == "manifest.json" else _read_regular_file(root, path)
                    info = zipfile.ZipInfo(arcname, timestamp)
                    info.compress_type = zipfile.ZIP_DEFLATED
                    archive.writestr(info, data)
        os.replace(tmp_path, output)
    finally:
        if tmp_path is not None:
            tmp_path.unlink(missing_ok=True)
    return output, len(files), output.stat().st_size, version


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[1])
    parser.add_argument("--output", type=Path)
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--no-pause", action="store_true", help=argparse.SUPPRESS)
    args = parser.parse_args(argv)
    try:
        root = args.root.resolve()
        if args.dry_run:
            files = collect_package_files(root)
            version = validate_manifest(root, files)["version"]
            output = _output(root, version, args.output)
            count = len(files)
            size = "dry-run"
        else:
            output, count, length, version = _build_zip(root, args.output)
            size = f"{length} bytes"
        print(f"v{version} | {count} files | {output} | {size}")
    except (OSError, ValueError, TypeError, RuntimeError) as error:
        parser.error(str(error))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
