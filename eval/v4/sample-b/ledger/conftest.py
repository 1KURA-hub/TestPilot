from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from functools import partial
from threading import Thread

import pytest
import requests

from lib.inventory import Inventory


@pytest.fixture
def catalog(tmp_path):
    (tmp_path / "brass.json").write_text('{"units": 7}')
    handler = partial(SimpleHTTPRequestHandler, directory=str(tmp_path))
    with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server:
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            yield f"http://127.0.0.1:{server.server_port}"
        finally:
            server.shutdown()
            thread.join()


@pytest.fixture
def anonymous_client(catalog):
    with requests.Session() as session:
        session.trust_env = False
        yield Inventory(session, catalog)
