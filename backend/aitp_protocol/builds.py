"""Wire types shared by the report collector and the API."""

import json
import re
from typing import Annotated, Literal
from urllib.parse import urlsplit

from pydantic import Field, field_validator, model_validator

from .inspection import Closed, Relative
from .snapshot import SHA, Hash, digest

Format = Literal["allure", "playwright-json"]
Label = Annotated[str, Field(pattern=r"^[\w.+-]+$", max_length=80)]
Link = Annotated[str, Field(max_length=1024, pattern=r"^https://[^\s?#\\]+$")]


class Coordinate(Closed):
    job: Label
    matrix: dict[Label, Label] = Field(default_factory=dict, max_length=12)
    shard: int = Field(default=1, ge=1, le=256)

    @property
    def key(self):
        return digest(json.dumps([self.job, self.matrix, self.shard], sort_keys=True))


class ExpectedJob(Coordinate):
    root: Relative
    format: Format


class BuildConfig(Closed):
    jobs: list[ExpectedJob] = Field(max_length=100)

    @model_validator(mode="after")
    def unique(self):
        if len({j.key for j in self.jobs}) != len(self.jobs):
            raise ValueError("Only one primary report per job, matrix and shard")
        return self


class OpenGroup(Closed):
    repository_id: int = Field(gt=0, le=2**63 - 1)
    repo: str = Field(pattern=r"^[\w-]+/[\w-][\w.-]*$", max_length=180)
    branch: str = Field(min_length=1, max_length=256)
    commit_sha: SHA
    external_run_id: str = Field(pattern=r"^[\w.-]+$", max_length=128)
    attempt: int = Field(default=1, ge=1, le=2**31 - 1)
    pr_number: int | None = Field(None, gt=0, le=2**31 - 1)


class Finish(Closed):
    interrupted: bool = False
    runner_failed: bool = False


class JobUpload(Coordinate):
    group_id: int = Field(gt=0, le=2**63 - 1)
    format: Format
    exit_code: int = Field(ge=-255, le=255)
    execution_url: Link | None = None
    original_report_url: Link | None = None

    @field_validator("execution_url", "original_report_url")
    @classmethod
    def private_link(cls, value):
        if value:
            url = urlsplit(value)
            if not url.hostname or url.username is not None or url.password is not None:
                raise ValueError("Invalid report link")
        return value


Status = Literal["passed", "failed", "broken", "skipped", "unknown"]
Text = Annotated[str, Field(max_length=512, pattern=r"^[^\x00]*$")]
Attachment = Annotated[str, Field(pattern=r"^[a-f0-9]{64}\.md$")]


def scrub(value):
    value = str(value).replace("\x00", "")
    value = re.sub(
        r"(?i)(bearer\s+|(?:password|secret|passwd|token|api[_-]?key|cookie|authorization)['\" ]*[:=]\s*).*",
        "[redacted]",
        value,
    )
    return re.sub(r"[\w.+-]+@[\w.-]+|[\w-]{40,}", "[redacted]", value)


def allure_name(full):
    """Retain Git joinability without sending redacted identifiers or parameters."""
    if scrub(full) == full and len(full) <= 512:
        return full
    key = digest(full.replace("#", "."))
    return f"git-sha256:{key[:32]}:{key[32:]}"


class Step(Closed):
    name: Text
    status: Status
    error: Text = ""
    depth: int = Field(default=0, ge=0, le=12)
    duration: int = Field(ge=0, le=86400000)
    attachments: list[Attachment] = Field(default_factory=list, max_length=8)

    @field_validator("name", "error")
    @classmethod
    def clean(cls, value):
        return scrub(value)


class AllureAttempt(Step):
    identity: Hash
    full_name: Text
    start: int = Field(ge=0)
    parameters: list[Text] = Field(max_length=32)
    steps: list[Step] = Field(max_length=100)
    befores: list[Step] = Field(max_length=100)
    afters: list[Step] = Field(max_length=100)

    @field_validator("full_name")
    @classmethod
    def clean_name(cls, value):
        return scrub(value)

    @field_validator("parameters")
    @classmethod
    def clean_parameters(cls, values):
        return [scrub(v) for v in values]


class AllureReport(Closed):
    attempts: list[AllureAttempt] = Field(max_length=4000)
