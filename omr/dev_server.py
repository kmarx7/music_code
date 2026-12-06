"""Local recognition server for development: serves api/omr.py's handler on port 8001.

Run:  .venv-omr/bin/python -m omr.dev_server
Then: OMR_DEV_URL=http://127.0.0.1:8001 npm run dev   (Next proxies /api/omr here)
"""

import importlib.util
from http.server import ThreadingHTTPServer
from pathlib import Path

PORT = 8001


def main() -> None:
    path = Path(__file__).resolve().parents[1] / "api" / "omr.py"
    spec = importlib.util.spec_from_file_location("api_omr", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    server = ThreadingHTTPServer(("127.0.0.1", PORT), module.handler)
    print(f"omr dev server on http://127.0.0.1:{PORT}/api/omr", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
