"""Printed sheet-music recognition: image/PDF bytes in, MusicXML text out.

homr (AGPL-3.0) is run as a separate process, never imported. Every file
lives in a TemporaryDirectory that is removed before the call returns, so
nothing the user sent stays on the server.
"""

from __future__ import annotations

import io
import subprocess
import sys
import tempfile
from pathlib import Path

MAX_PIXELS = 40_000_000
MAX_PDF_BYTES = 4 * 1024 * 1024
MAX_PDF_PAGES = 10
PDF_DPI = 200
DEFAULT_TIMEOUT_S = 120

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
    def __init__(self, code: str, message: str | None = None):
        super().__init__(message or MESSAGES[code])
        self.code = code
        self.message = message or MESSAGES[code]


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


def _homr_bin() -> str:
    return str(Path(sys.executable).with_name("homr"))


def recognize_image(data: bytes, *, timeout_s: float = DEFAULT_TIMEOUT_S) -> str:
    kind = sniff(data)
    if kind not in ("jpeg", "png", "webp"):
        raise OmrError("BAD_TYPE")
    _check_pixels(data)
    with tempfile.TemporaryDirectory(prefix="omr-") as tmp:
        image = Path(tmp) / f"page.{ 'jpg' if kind == 'jpeg' else kind }"
        image.write_bytes(data)
        try:
            subprocess.run(
                [_homr_bin(), "--no-title", str(image)],
                cwd=tmp,
                timeout=timeout_s,
                check=True,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
        except subprocess.TimeoutExpired as exc:
            raise OmrError("TIMEOUT") from exc
        except (subprocess.CalledProcessError, OSError) as exc:
            raise OmrError("FAILED") from exc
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
