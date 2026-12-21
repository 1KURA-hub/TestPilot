from aitp_ci import cli


def test_pack(tmp_path):
    p = tmp_path / "trace.zip"
    p.write_bytes(b"x" * 1000)
    link = tmp_path / "escape.png"
    link.symlink_to(p)
    report = {
        "suites": [
            {
                "specs": [
                    {
                        "tests": [
                            {
                                "results": [
                                    {
                                        "status": "failed",
                                        "attachments": [
                                            {"name": "file", "path": str(f)} for f in [p, link]
                                        ],
                                    }
                                ]
                            }
                        ]
                    }
                ]
            }
        ]
    }
    packed = cli.pack(report, tmp_path, 600)
    assert b"trace.zip" not in packed
    assert b"escape.png" not in packed
    assert cli.build_key({"repo": "a", "external_run_id": "b", "attempt": 2}) == "a:b:2"


def test_timeout(monkeypatch):
    monkeypatch.setattr(cli, "api", lambda *a, **kw: {"report_url": "link", "status": "running"})
    from types import SimpleNamespace

    assert cli.run(SimpleNamespace(timeout=0, wait=True, suite="smoke", environment=None)) == 2
