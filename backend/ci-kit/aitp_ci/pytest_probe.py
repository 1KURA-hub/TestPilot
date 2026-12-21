"""Runs only inside the credential-free, disposable test container."""

import json
import os
import sys
from pathlib import Path


def main():
    import pytest
    import requests

    phase, target, fixture, status = sys.argv[1:]
    expected = int(status)
    count = 0
    injected = 0
    passed = skipped = retries = 0
    failure = None
    collected = set()
    send = requests.Session.send

    def change_status(session, request, **kwargs):
        nonlocal injected
        response = send(session, request, **kwargs)
        if response.status_code == expected:
            injected += 1
            response.status_code = 503 if expected != 503 else 200
        return response

    class EvidencePlugin:
        def pytest_collection_finish(self, session):
            nonlocal count, failure
            count = len(session.items)
            for item in session.items:
                if phase != "checking" and (
                    fixture not in item.fixturenames
                    or item.get_closest_marker("xfail")
                    or item.get_closest_marker("skip")
                    or item.get_closest_marker("flaky")
                ):
                    failure = "runner"
                collected.add(item.nodeid)

        @pytest.hookimpl(hookwrapper=True)
        def pytest_runtest_call(self, item):
            if phase == "counterexample":
                requests.Session.send = change_status
            try:
                yield
            finally:
                requests.Session.send = send

        @pytest.hookimpl(hookwrapper=True)
        def pytest_runtest_makereport(self, item, call):
            nonlocal failure, passed, skipped, retries
            report = (yield).get_result()
            if report.skipped or hasattr(report, "wasxfail"):
                skipped += 1
            if call.when == "call":
                if item.nodeid not in collected:
                    retries += 1
                collected.discard(item.nodeid)
                if report.passed:
                    passed += 1
            if report.failed and not failure:
                failure = call.when if call.when != "call" else "runner"
                if (
                    call.when == "call"
                    and call.excinfo
                    and call.excinfo.errisinstance(AssertionError)
                ):
                    failure = "assertion"
                    if phase == "counterexample":
                        last = call.excinfo.traceback[-1]
                        if injected != 1 or Path(last.path).resolve() != Path(target).resolve():
                            failure = "runner"

    sys.path.insert(0, os.getcwd())
    options = ["-o", "addopts=", "-p", "no:cacheprovider", "--tb=no", "-q", "--disable-warnings"]
    if phase in ("collecting", "checking"):
        options.append("--collect-only")
    if phase != "checking":
        options.append(target)
    code = int(pytest.main(options, plugins=[EvidencePlugin()]))
    if code == 2 and not failure:
        failure = "interrupted"
    print(
        "AITP_RESULT="
        + json.dumps(
            dict(
                exit_code=code,
                collected=count,
                passed=passed,
                skipped=skipped,
                retries=retries,
                failure=failure,
            )
        ),
        flush=True,
    )
    return code


if __name__ == "__main__":
    sys.exit(main())
