"""Repository-authenticated metadata exchange only. No test execution."""

import os

from aitp_protocol.generation import Claim, Lease, Renewal, Report

from .cli import api
from .inspection import github_payload


class RunnerLease:
    def __init__(self, repository_id: int, generation_id: int, attempt: int, checkout, description):
        if repository_id <= 0:
            raise ValueError("Invalid binding")
        source = github_payload(checkout, description)
        claim = Claim(
            **source.model_dump(exclude={"description", "run_number", "attempt"}),
            run_id=int(os.environ["GITHUB_RUN_ID"]),
            generation_id=generation_id,
            attempt=attempt,
        )
        path = f"repositories/{repository_id}/generations"
        grant = api("POST", path + "/claim", json=claim.model_dump())
        self.task = grant["task"]
        if (
            self.task["id"],
            self.task["repository_id"],
            self.task["request"]["commit_sha"],
            self.task["attempts"][-1]["number"],
        ) != (generation_id, repository_id, source.commit_sha, attempt):
            raise ValueError("Mismatched grant")
        self._lease = Lease(**claim.model_dump(), lease=grant["lease"])
        self._path = f"{path}/{generation_id}"
        self.expires_at = grant["expires_at"]

    def renew(self, phase):
        data = Renewal(**self._lease.model_dump(), phase=phase)
        self.expires_at = api("POST", self._path + "/renew", json=data.model_dump())

    def report(self, evidence):
        data = Report(**self._lease.model_dump(), evidence=evidence)
        return api("POST", self._path + "/report", json=data.model_dump())
