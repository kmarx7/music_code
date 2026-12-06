"""Vercel Python function: POST /api/omr

  ?kind=image            body = JPEG/PNG/WebP bytes   -> {"ok": true, "musicxml": str}
  ?kind=pdf-info         body = PDF bytes             -> {"ok": true, "pages": int}
  ?kind=pdf&page=<0..>   body = PDF bytes             -> {"ok": true, "musicxml": str}
  failure                                             -> {"ok": false, "code": str, "message": str}

Nothing the user sends is stored. The log line carries only kind, byte
count, milliseconds and the result code.
"""

from __future__ import annotations

import json
import sys
import time
from http.server import BaseHTTPRequestHandler
from pathlib import Path
from urllib.parse import parse_qs, urlparse

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from omr.service import (  # noqa: E402
    OmrError,
    pdf_page_count,
    recognize_image,
    render_pdf_page,
)

MAX_BODY_BYTES = int(4.5 * 1024 * 1024)

STATUS = {
    "BAD_TYPE": 400,
    "BAD_PAGE": 400,
    "BAD_KIND": 400,
    "TOO_LARGE": 413,
    "TOO_MANY_PIXELS": 413,
    "TOO_MANY_PAGES": 413,
    "NO_NOTES": 422,
    "FAILED": 422,
    "TIMEOUT": 504,
}


def _fail(code: str, message: str) -> tuple[int, dict]:
    return STATUS.get(code, 500), {"ok": False, "code": code, "message": message}


def handle(kind: str | None, page: str | None, body: bytes) -> tuple[int, dict]:
    try:
        if kind == "image":
            return 200, {"ok": True, "musicxml": recognize_image(body)}
        if kind == "pdf-info":
            return 200, {"ok": True, "pages": pdf_page_count(body)}
        if kind == "pdf":
            if page is None or not page.isdigit():
                raise OmrError("BAD_PAGE")
            png = render_pdf_page(body, int(page))
            return 200, {"ok": True, "musicxml": recognize_image(png)}
        return _fail("BAD_KIND", "알 수 없는 요청입니다.")
    except OmrError as err:
        if err.detail:
            _log_error(err.code, err.detail)
        return _fail(err.code, err.message)
    except Exception as exc:
        _log_error(type(exc).__name__, str(exc))
        return _fail("FAILED", "악보를 읽지 못했습니다. 다시 시도해 주세요.")


def _log_error(kind: str, detail: str) -> None:
    """Server-side diagnostics only: error type and message (paths, homr's stderr), never the user's bytes."""
    print(json.dumps({"omr_error": kind, "detail": detail[-600:]}, ensure_ascii=False), file=sys.stderr, flush=True)


class handler(BaseHTTPRequestHandler):  # noqa: N801 (Vercel looks up this name)
    def do_POST(self) -> None:  # noqa: N802
        started = time.monotonic()
        query = parse_qs(urlparse(self.path).query)
        kind = (query.get("kind") or [None])[0]
        page = (query.get("page") or [None])[0]
        length = int(self.headers.get("content-length") or 0)
        if length > MAX_BODY_BYTES:
            status, payload = _fail("TOO_LARGE", "파일이 너무 큽니다.")
        else:
            status, payload = handle(kind, page, self.rfile.read(length))
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("content-type", "application/json; charset=utf-8")
        self.send_header("cache-control", "no-store")
        self.send_header("content-length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)
        ms = int((time.monotonic() - started) * 1000)
        code = "OK" if payload.get("ok") else payload.get("code")
        print(json.dumps({"omr": kind, "bytes": length, "ms": ms, "code": code}), flush=True)

    def log_message(self, format: str, *args) -> None:  # silence default access log
        return
