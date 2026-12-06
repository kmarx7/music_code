"""Printed sheet-music recognition: image/PDF bytes in, MusicXML text out.

homr (AGPL-3.0) is run as a separate process, never imported. Every file
lives in a TemporaryDirectory that is removed before the call returns, so
nothing the user sent stays on the server.

homr keeps its models inside its own package folder and downloads them there
when missing. On Vercel /tmp (500 MB) is too small for the packages plus the
models, so the models are fetched at build time into omr/models and linked into
homr's folder. If homr's folder is read-only, the (unmodified) package is
copied, without models, to /tmp first. `homr --init` then only checks the
models. The cache holds only homr's code and models, never user files.
"""

from __future__ import annotations

import fcntl
import io
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

MAX_PIXELS = 40_000_000
MAX_PDF_BYTES = 4 * 1024 * 1024
MAX_PDF_PAGES = 10
PDF_DPI = 200
DEFAULT_TIMEOUT_S = 120
INIT_TIMEOUT_S = 240
CACHE_ROOT = Path(tempfile.gettempdir()) / "homr-cache"
#: Models fetched at build time (scripts/fetch-omr-models.mjs) and shipped read-only with the function.
BUNDLED_MODELS = Path(__file__).resolve().parent / "models"

MESSAGES = {
    "BAD_TYPE": "JPG·PNG·WebP 사진이나 PDF만 읽을 수 있습니다.",
    "TOO_LARGE": "파일이 너무 큽니다. 쪽을 나눠 사진으로 올려 주세요.",
    "TOO_MANY_PIXELS": "사진이 너무 큽니다. 더 작게 줄여 다시 올려 주세요.",
    "TOO_MANY_PAGES": "PDF는 한 번에 10쪽까지 읽을 수 있습니다.",
    "BAD_PAGE": "PDF에 그 쪽이 없습니다.",
    "TIMEOUT": "인식 시간이 너무 오래 걸렸습니다. 다시 시도해 주세요.",
    "NO_NOTES": "읽은 음이 없습니다.",
    "FAILED": "악보를 읽지 못했습니다. 더 밝고 반듯하게 찍어 다시 올려 주세요.",
}


class OmrError(Exception):
    def __init__(self, code: str, message: str | None = None, detail: str = ""):
        super().__init__(message or MESSAGES[code])
        self.code = code
        self.message = message or MESSAGES[code]
        #: Diagnostics for the server log (homr's stderr, paths); never shown to the user, never user data.
        self.detail = detail


def sniff(data: bytes) -> str | None:
    if data[:3] == b"\xff\xd8\xff":
        return "jpeg"
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return "png"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "webp"
    if data[:5] == b"%PDF-":
        return "pdf"
    return None


def _check_pixels(data: bytes) -> None:
    from PIL import Image

    try:
        with Image.open(io.BytesIO(data)) as img:
            width, height = img.size
    except Exception as exc:  # unreadable header
        raise OmrError("FAILED") from exc
    if width * height > MAX_PIXELS:
        raise OmrError("TOO_MANY_PIXELS")


def homr_runtime(package_dir: Path, cache_root: Path, *, writable: bool | None = None) -> dict[str, str]:
    """Environment for `python -m homr.main`: in place if homr's folder is writable, else from a copy in cache_root.

    PYTHONPATH always carries this process's sys.path, so the child finds the same packages.
    """
    if writable is None:
        writable = os.access(package_dir, os.W_OK)
    env = dict(os.environ)
    # The child gets this process's import path: on Vercel the packages are added to sys.path at runtime.
    import_path = [entry for entry in sys.path if entry]
    if writable:
        env["PYTHONPATH"] = os.pathsep.join(import_path)
        return env
    copy = cache_root / "homr"
    cache_root.mkdir(parents=True, exist_ok=True)
    with open(cache_root / ".lock", "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        if not (cache_root / ".copied").exists():
            shutil.rmtree(copy, ignore_errors=True)
            shutil.copytree(package_dir, copy, ignore=shutil.ignore_patterns("*.onnx", "*.zip", "__pycache__"))
            (cache_root / ".copied").write_text("ok")
    env["PYTHONPATH"] = os.pathsep.join([str(cache_root), *import_path])
    return env


def link_bundled_models(models_dir: Path, package_dir: Path) -> int:
    """Links each bundled model into homr's folder where homr looks for it (no copy, no download). Returns links made."""
    if not models_dir.is_dir():
        return 0
    made = 0
    for model in sorted(models_dir.glob("*/*.onnx")):
        target = package_dir / model.parent.name / model.name
        if target.exists() or not target.parent.is_dir():
            continue
        target.symlink_to(model)
        made += 1
    return made


def _homr_env() -> dict[str, str]:
    import importlib.util

    spec = importlib.util.find_spec("homr")
    if spec is None or not spec.submodule_search_locations:
        raise OmrError("FAILED")
    package_dir = Path(next(iter(spec.submodule_search_locations)))
    env = homr_runtime(package_dir, CACHE_ROOT)
    active = CACHE_ROOT / "homr" if env["PYTHONPATH"].split(os.pathsep)[0] == str(CACHE_ROOT) else package_dir
    link_bundled_models(BUNDLED_MODELS, active)
    _ensure_models(env)
    return env


def _ensure_models(env: dict[str, str]) -> None:
    """Downloads homr's models once per instance (homr --init), into whichever homr the env points at."""
    CACHE_ROOT.mkdir(parents=True, exist_ok=True)
    with open(CACHE_ROOT / ".lock", "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        if (CACHE_ROOT / ".models").exists():
            return
        try:
            subprocess.run(
                [sys.executable, "-m", "homr.main", "--init", "--no-title"],
                cwd=CACHE_ROOT, env=env, timeout=INIT_TIMEOUT_S, check=True,
                stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True,
            )
        except subprocess.TimeoutExpired as exc:
            raise OmrError("TIMEOUT", detail="homr --init timed out") from exc
        except subprocess.CalledProcessError as exc:
            raise OmrError("FAILED", detail=f"homr --init: {exc.stderr or ''}") from exc
        except OSError as exc:
            raise OmrError("FAILED", detail=f"homr --init: {exc}") from exc
        (CACHE_ROOT / ".models").write_text("ok")


def recognize_image(data: bytes, *, timeout_s: float = DEFAULT_TIMEOUT_S) -> str:
    kind = sniff(data)
    if kind not in ("jpeg", "png", "webp"):
        raise OmrError("BAD_TYPE")
    _check_pixels(data)
    with tempfile.TemporaryDirectory(prefix="omr-") as tmp:
        image = Path(tmp) / f"page.{ 'jpg' if kind == 'jpeg' else kind }"
        image.write_bytes(data)
        env = _homr_env()
        try:
            subprocess.run(
                [sys.executable, "-m", "homr.main", "--no-title", str(image)],
                cwd=tmp,
                env=env,
                timeout=timeout_s,
                check=True,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.PIPE,
                text=True,
            )
        except subprocess.TimeoutExpired as exc:
            raise OmrError("TIMEOUT", detail="homr timed out") from exc
        except subprocess.CalledProcessError as exc:
            raise OmrError("FAILED", detail=f"homr: {exc.stderr or ''}") from exc
        except OSError as exc:
            raise OmrError("FAILED", detail=f"homr: {exc}") from exc
        result = image.with_suffix(".musicxml")
        if not result.exists():
            raise OmrError("FAILED")
        xml = result.read_text(encoding="utf-8")
    if "<pitch>" not in xml:
        raise OmrError("NO_NOTES")
    return xml


def _open_pdf(data: bytes):
    import pypdfium2 as pdfium

    if sniff(data) != "pdf":
        raise OmrError("BAD_TYPE")
    if len(data) > MAX_PDF_BYTES:
        raise OmrError("TOO_LARGE")
    try:
        pdf = pdfium.PdfDocument(data)
    except Exception as exc:
        raise OmrError("FAILED") from exc
    if len(pdf) > MAX_PDF_PAGES:
        pdf.close()
        raise OmrError("TOO_MANY_PAGES")
    return pdf


def pdf_page_count(data: bytes) -> int:
    pdf = _open_pdf(data)
    try:
        return len(pdf)
    finally:
        pdf.close()


def render_pdf_page(data: bytes, page: int) -> bytes:
    pdf = _open_pdf(data)
    try:
        if not 0 <= page < len(pdf):
            raise OmrError("BAD_PAGE")
        bitmap = pdf[page].render(scale=PDF_DPI / 72)
        image = bitmap.to_pil()
        if image.width * image.height > MAX_PIXELS:
            raise OmrError("TOO_MANY_PIXELS")
        buf = io.BytesIO()
        image.save(buf, format="PNG")
        return buf.getvalue()
    finally:
        pdf.close()
