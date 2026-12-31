"""Package the local converter with the current project helpers."""
import argparse
import hashlib
import json
import os
import re
import unicodedata
import stat
import tempfile
import zipfile
from contextlib import ExitStack
from pathlib import Path, PureWindowsPath

if __package__:
    from .pack_extension import _read_regular_file, _reject_link
else:
    from pack_extension import _read_regular_file, _reject_link


SOURCE_DIR = "本機轉檔助手來源"
LEGACY_SOURCE_DIR = "青溪版本機轉檔助手"
MAX_FILE = 512 * 1024**2
MAX_TOTAL = 4 * 1024**3
REQUIRED = {"converter/program/soffice.exe", "runtime/python.exe"}
PROJECT_FILES = (
    "helper/start-helper.ps1",
    "helper/attachment-title.py",
    "helper/convert-office.py",
    "helper/merge-pdfs.py",
    "helper/ocr-image.ps1",
    "installer/install-converter.ps1",
)
COMMANDS = {
    "安裝本機轉檔助手.cmd": "Install",
    "啟動轉檔助手.cmd": "Start",
    "重新啟動轉檔助手.cmd": "Restart",
    "移除本機轉檔助手.cmd": "Uninstall",
}


def _checked_path(path):
    path = Path(path).absolute()
    for item in (*reversed(path.parents), path):
        _reject_link(item)
    return path.resolve()


def find_source_zip(root_dir, source_zip=None):
    if source_zip is None:
        folder = _checked_path(Path(root_dir) / SOURCE_DIR)
        if not folder.exists():
            folder = _checked_path(Path(root_dir) / LEGACY_SOURCE_DIR)
        matches = list(folder.glob("*.zip"))
        if len(matches) != 1:
            raise ValueError(f"{folder} 找到 {len(matches)} 個 ZIP，請用 --source-zip 指定來源")
        source_zip = matches[0]
    source = _checked_path(source_zip)
    if not source.is_file():
        raise ValueError(f"找不到來源 ZIP：{source}")
    if source.stat().st_nlink > 1:
        raise ValueError("Hard-linked ZIP")
    return source


def _project(root):
    manifest = json.loads(_read_regular_file(root, root / "manifest.json"))
    name, version = manifest.get("name"), manifest.get("version")
    if not isinstance(name, str) or not name.strip():
        raise ValueError("Invalid name")
    if (not isinstance(version, str)
            or not re.fullmatch(r"(?:0|[1-9][0-9]{0,4})(?:\.(?:0|[1-9][0-9]{0,4})){0,3}", version)
            or not any(map(int, version.split(".")))
            or any(int(part) > 65535 for part in version.split("."))):
        raise ValueError("Invalid version")
    files = {key: _read_regular_file(root, root / key) for key in PROJECT_FILES}
    for filename, action in COMMANDS.items():
        files[filename] = (
            '@echo off\r\nsetlocal DisableDelayedExpansion\r\n'
            '"%SystemRoot%\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" '
            '-NoProfile -ExecutionPolicy Bypass -File "%~dp0installer\\install-converter.ps1" '
            f'-Action {action}\r\nset "RESULT=%errorlevel%"\r\npause\r\nexit /b %RESULT%\r\n'
        ).encode()
    files["使用說明.txt"] = (
        f"{name} 本機轉檔助手 v{version}\r\n"
        "支援 Word/Excel 轉檔、Windows 10/11 內建繁中 OCR，以及 Gmail 圖片與 50 MB 附件。\r\n"
        "安裝：解壓縮整個資料夾，雙擊「安裝本機轉檔助手.cmd」。\r\n"
        "啟動或重啟：雙擊「啟動轉檔助手.cmd」或「重新啟動轉檔助手.cmd」。\r\n"
        "移除：雙擊「移除本機轉檔助手.cmd」，完成後再刪除解壓縮的資料夾。\r\n"
    ).encode()
    return version, files


def _entries(archive):
    entries = {}
    seen = set()
    directories = set()
    regular = set()
    prefix = None
    for info in archive.infolist():
        name = info.orig_filename
        parts = name.removesuffix("/").split("/")
        mode = info.external_attr >> 16
        if ("\\" in name or "\0" in name or PureWindowsPath(name).drive
                or any(part in ("", ".", "..") for part in parts)
                or info.compress_type not in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED)
                or any(part.endswith(".") or part[-1:].isspace()
                       or re.fullmatch(r"con|prn|aux|nul|(?:com|lpt)[1-9\u00b9\u00b2\u00b3]",
                                       part.split(".")[0].rstrip().lower())
                       for part in parts)
                or any(c in '<>:"|?*' or unicodedata.category(c) == "Cc" for c in name)
                or stat.S_ISLNK(mode)):
            raise ValueError(f"Unsafe ZIP entry: {name}")
        directory = info.is_dir() or stat.S_ISDIR(mode)
        relative = name.removesuffix("/")
        key = relative.lower()
        parents = {"/".join(parts[:index]).lower() for index in range(1, len(parts))}
        if key in seen or parents & regular or (not directory and key in directories):
            raise ValueError(f"Conflicting ZIP entry: {name}")
        seen.add(key)
        directories.update(parents)
        if directory:
            directories.add(key)
            continue
        regular.add(key)
        if info.file_size > MAX_FILE:
            raise ValueError("ZIP entry too large")
        if stat.S_IFMT(mode) and not stat.S_ISREG(mode):
            raise ValueError(f"Non-regular ZIP entry: {name}")
        if parts[0] in ("converter", "runtime"):
            current = ""
        elif len(parts) > 2 and parts[1] in ("converter", "runtime"):
            current = parts[0]
        else:
            continue
        if prefix is None:
            prefix = current
        if current != prefix:
            raise ValueError("Expected a single ZIP root")
        relative = name[len(prefix) + 1:] if prefix else name
        if relative in entries or info.flag_bits & 1:
            raise ValueError(f"Duplicate or encrypted ZIP entry: {name}")
        entries[relative] = info
    missing = REQUIRED - entries.keys()
    if missing:
        raise ValueError(f"Missing ZIP entries: {', '.join(sorted(missing))}")
    if prefix and any(not info.filename.startswith(prefix + "/") for info in archive.infolist()):
        raise ValueError("Expected a single ZIP root")
    return entries


def _outputs(root, source, version, output_path):
    output = _checked_path(output_path or root / "release" / f"Guangming-Converter-v{version}-windows-x64.zip")
    if output.suffix.lower() != ".zip" or any(c in output.name for c in "\r\n"):
        raise ValueError("Output path must end with .zip")
    checksum = _checked_path(output.with_name(output.name + ".sha256"))
    for path in (output, checksum):
        if path == source or any(
            path.is_relative_to(root / folder) for folder in (SOURCE_DIR, LEGACY_SOURCE_DIR)
        ):
            raise ValueError(f"Protected source path: {path}")
        if path.exists() and (not path.is_file() or path.stat().st_nlink > 1):
            raise ValueError(f"Unsafe output: {path}")
    if checksum.exists():
        filename = output.name.encode()
        with checksum.open("rb") as stream:
            content = stream.read(len(filename) + 69)
        if not re.fullmatch(rb"[0-9a-f]{64}  " + re.escape(filename) + rb"\r?\n?", content):
            raise ValueError("Refusing to overwrite invalid checksum")
    if output.exists():
        with output.open("rb") as stream:
            if stream.read(4) not in (b"PK\x03\x04", b"PK\x05\x06") or not zipfile.is_zipfile(stream):
                raise ValueError("Refusing to overwrite non-zip file")
    return output, checksum


def _temporary(stack, directory):
    file = tempfile.NamedTemporaryFile(dir=directory, delete=False)
    path = Path(file.name)
    stack.callback(path.unlink, missing_ok=True)
    return file, path


def _pack(root_dir, source_zip, output_path, dry_run, source_sha256=None):
    root = _checked_path(root_dir)
    version, files = _project(root)
    source = find_source_zip(root, source_zip)
    output, checksum = _outputs(root, source, version, output_path)
    prefix = f"Guangming-Converter-v{version}/"
    with ExitStack() as cleanup:
        stream = cleanup.enter_context(source.open("rb"))
        if source_sha256 is not None:
            if not re.fullmatch(r"[0-9a-fA-F]{64}", source_sha256):
                raise ValueError("Invalid source SHA-256")
            if hashlib.file_digest(stream, "sha256").hexdigest() != source_sha256.lower():
                raise ValueError("Source SHA-256 mismatch")
            stream.seek(0)
        archive = cleanup.enter_context(zipfile.ZipFile(stream))
        entries = _entries(archive)
        size = sum(info.file_size for info in entries.values())
        total = sum(map(len, files.values()))
        if size + total > MAX_TOTAL:
            raise ValueError("Package too large")
        count = len(entries) + len(files)
        if dry_run:
            print(f"{output}：{count} 個檔案，來源解壓縮大小 {size} bytes")
            return output

        output.parent.mkdir(parents=True, exist_ok=True)
        temporary, zip_path = _temporary(cleanup, output.parent)
        with temporary, zipfile.ZipFile(temporary, "w", zipfile.ZIP_DEFLATED) as target:
            for name, data in files.items():
                target.writestr(prefix + name, data)
            for name, info in entries.items():
                with archive.open(info) as reader, target.open(prefix + name, "w", force_zip64=True) as writer:
                    copied = 0
                    while chunk := reader.read(1024 * 1024):
                        copied += len(chunk)
                        total += len(chunk)
                        if copied > MAX_FILE or total > MAX_TOTAL:
                            raise ValueError("Package size limit exceeded")
                        writer.write(chunk)
        with zip_path.open("rb") as stream:
            digest = hashlib.file_digest(stream, "sha256").hexdigest()
        temporary, hash_path = _temporary(cleanup, output.parent)
        with temporary:
            temporary.write(f"{digest}  {output.name}\n".encode())
        backup = None
        if output.exists():
            with ExitStack() as reservation:
                temporary, backup = _temporary(reservation, output.parent)
                temporary.close()
                os.replace(output, backup)
                reservation.pop_all()
        try:
            os.replace(zip_path, output)
            os.replace(hash_path, checksum)
        except OSError:
            if backup is not None:
                os.replace(backup, output)
            else:
                output.unlink(missing_ok=True)
            raise
        if backup is not None:
            backup.unlink()
    return output


def build_converter_zip(root_dir, source_zip=None, output_path=None, source_sha256: str | None = None):
    return _pack(root_dir, source_zip, output_path, False, source_sha256)


def main(argv=None):
    parser = argparse.ArgumentParser(description="打包本機轉檔助手")
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[1])
    parser.add_argument("--source-zip", type=Path)
    parser.add_argument("--source-sha256")
    parser.add_argument("--output", type=Path)
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args(argv)
    try:
        output = _pack(args.root, args.source_zip, args.output, args.dry_run, args.source_sha256)
    except (OSError, ValueError, zipfile.BadZipFile, RuntimeError) as error:
        print(f"打包失敗：{error}")
        return 1
    if not args.dry_run:
        print(output)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
