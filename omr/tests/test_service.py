import importlib.util
import io
import json
import struct
import tempfile
import zlib
from pathlib import Path

import pytest

from omr.service import OmrError, pdf_page_count, recognize_image, render_pdf_page

ROOT = Path(__file__).resolve().parents[2]
FIXTURES = Path(__file__).parent / "fixtures"


def load_api():
    spec = importlib.util.spec_from_file_location("api_omr", ROOT / "api" / "omr.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def png_header(width: int, height: int) -> bytes:
    """A PNG whose header claims width x height (no real pixel data needed)."""
    ihdr = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    chunk = b"IHDR" + ihdr
    return (
        b"\x89PNG\r\n\x1a\n"
        + struct.pack(">I", len(ihdr))
        + chunk
        + struct.pack(">I", zlib.crc32(chunk))
        + struct.pack(">I", 0)
        + b"IEND"
        + struct.pack(">I", zlib.crc32(b"IEND"))
    )


def make_pdf(pages: int) -> bytes:
    import pypdfium2 as pdfium

    pdf = pdfium.PdfDocument.new()
    for _ in range(pages):
        pdf.new_page(595, 842)
    buf = io.BytesIO()
    pdf.save(buf)
    return buf.getvalue()


def omr_temp_dirs() -> int:
    return len(list(Path(tempfile.gettempdir()).glob("omr-*")))


def test_rejects_non_image():
    with pytest.raises(OmrError) as err:
        recognize_image(b"hello")
    assert err.value.code == "BAD_TYPE"


def test_rejects_huge_pixels():
    with pytest.raises(OmrError) as err:
        recognize_image(png_header(9000, 5000))
    assert err.value.code == "TOO_MANY_PIXELS"


def test_reads_fixture():
    xml = recognize_image((FIXTURES / "twinkle.png").read_bytes())
    assert xml.count("<step>") == 42
    first = xml.index("<pitch>")
    assert "<step>C</step>" in xml[first : first + 80]
    assert "<octave>4</octave>" in xml[first : first + 120]
    assert "<fifths>0</fifths>" in xml


def test_leaves_no_files():
    before = omr_temp_dirs()
    recognize_image((FIXTURES / "twinkle.png").read_bytes())
    with pytest.raises(OmrError):
        recognize_image(b"\x89PNG\r\n\x1a\nbroken")
    assert omr_temp_dirs() == before


def test_pdf_pages():
    two = make_pdf(2)
    assert pdf_page_count(two) == 2
    assert render_pdf_page(two, 1).startswith(b"\x89PNG")
    with pytest.raises(OmrError) as err:
        render_pdf_page(two, 2)
    assert err.value.code == "BAD_PAGE"
    with pytest.raises(OmrError) as err:
        pdf_page_count(make_pdf(11))
    assert err.value.code == "TOO_MANY_PAGES"
    with pytest.raises(OmrError) as err:
        pdf_page_count(b"%PDF-1.7\n" + b"0" * (4 * 1024 * 1024))
    assert err.value.code == "TOO_LARGE"


def test_handler_maps_errors():
    api = load_api()
    status, body = api.handle("image", None, b"hello")
    assert status == 400
    assert body["ok"] is False and body["code"] == "BAD_TYPE"
    assert isinstance(body["message"], str) and body["message"]
    status, body = api.handle("nope", None, b"")
    assert status == 400 and body["ok"] is False
    status, body = api.handle("pdf", "x", make_pdf(1))
    assert status == 400 and body["code"] == "BAD_PAGE"
    status, body = api.handle("pdf-info", None, make_pdf(2))
    assert status == 200 and body == {"ok": True, "pages": 2}
    json.dumps(body)


def test_handler_logs_unexpected_errors_without_user_data(capsys, monkeypatch):
    api = load_api()

    def boom(data):
        raise RuntimeError("cannot open /var/task/homr")

    monkeypatch.setattr(api, "recognize_image", boom)
    status, body = api.handle("image", None, b"\x89PNG secret-bytes")
    assert status == 422 and body["code"] == "FAILED"
    logged = capsys.readouterr().err
    assert "RuntimeError" in logged and "/var/task/homr" in logged
    assert "secret-bytes" not in logged
