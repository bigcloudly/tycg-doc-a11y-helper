"""Build a Chrome Web Store archive using only the extension files."""

import argparse
import json
import re
import zipfile
from pathlib import Path, PureWindowsPath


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
    for group in manifest.get("web_accessible_resources", []):
        yield from group.get("resources", [])


def validate_manifest(root_dir):
    root = Path(root_dir).resolve()
    path = _inside(root, root / "manifest.json")
    manifest = json.loads(path.read_text(encoding="utf-8"))
    if manifest.get("manifest_version") != 3:
        raise ValueError("Expected manifest_version 3")
    name = manifest.get("name")
    if not isinstance(name, str) or not name.strip():
        raise ValueError("Invalid name")
    version = manifest.get("version")
    if (not isinstance(version, str)
            or not re.fullmatch(r"\d+(?:\.\d+){0,3}", version, re.ASCII)
            or any(int(part) > 65535 for part in version.split("."))):
        raise ValueError("Invalid version")

    for resource in _resources(manifest):
        if not isinstance(resource, str) or not resource:
            raise ValueError("Invalid resource path")
        windows = PureWindowsPath(resource)
        if windows.anchor or ".." in windows.parts:
            raise ValueError(f"Unsafe resource: {resource}")
        relative = resource.replace("\\", "/")
        if "*" in relative:
            prefix = relative.split("*", 1)[0].rpartition("/")[0]
            target = (root / prefix).resolve()
            if not target.is_relative_to(root):
                raise ValueError(f"Unsafe resource: {resource}")
        else:
            target = (root / relative).resolve()
            if target == root or not target.is_relative_to(root) or not target.is_file():
                raise ValueError(f"Invalid or missing resource: {resource}")
    return manifest


def collect_package_files(root_dir):
    root = Path(root_dir).resolve()
    files = []

    def visit(path, ancestors):
        name = path.name
        if (name.startswith(".") or name.lower() in {"__pycache__", "thumbs.db"}
                or path.suffix.lower() in {".pyc", ".pyo", ".log"}):
            return
        target = _inside(root, path)
        if target.is_dir():
            if target in ancestors:
                raise ValueError(f"Directory cycle: {path}")
            for child in path.iterdir():
                visit(child, ancestors | {target})
        elif target.is_file():
            files.append((target, path.relative_to(root).as_posix()))

    for name in ("manifest.json", "LICENSE", "src", "icons"):
        path = root / name
        if path.is_symlink() or (path.is_file() if name in ("manifest.json", "LICENSE") else path.is_dir()):
            visit(path, set())
    return sorted(files, key=lambda item: item[1])


def _output(root, version, output_path):
    if output_path is not None:
        return Path(output_path).absolute()
    return root / "release" / f"tycg-doc-a11y-helper-v{version}.zip"


def build_zip(root_dir, output_path=None):
    root = Path(root_dir).resolve()
    version = validate_manifest(root)["version"]
    files = collect_package_files(root)
    output = _output(root, version, output_path)
    if any(path == output.resolve() for path, _ in files):
        raise ValueError("Output would overwrite a package file")
    output.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(output, "w", zipfile.ZIP_DEFLATED) as archive:
        for path, arcname in files:
            archive.write(path, arcname)
    return output, len(files), output.stat().st_size


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[1])
    parser.add_argument("--output", type=Path)
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--no-pause", action="store_true", help=argparse.SUPPRESS)
    args = parser.parse_args(argv)
    try:
        root = args.root.resolve()
        version = validate_manifest(root)["version"]
        if args.dry_run:
            output = _output(root, version, args.output)
            count = len(collect_package_files(root))
            size = "dry-run"
        else:
            output, count, length = build_zip(root, args.output)
            size = f"{length} bytes"
        print(f"v{version} | {count} files | {output} | {size}")
    except (OSError, ValueError, TypeError, RuntimeError) as error:
        parser.error(str(error))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
