"""Version 1 of the metadata exchanged by the trusted scanner and platform."""

from typing import Annotated, Literal

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, model_validator


def safe_path(value: str) -> str:
    if value != "." and any(
        part in {"", ".", ".."} or part.lower().startswith((".env", ".git", ".ssh"))
        for part in value.split("/")
    ):
        raise ValueError("Expected a relative checkout path")
    return value


Relative = Annotated[
    str, Field(min_length=1, max_length=240, pattern=r"^[\w@./-]+$"), AfterValidator(safe_path)
]
Workflow = Annotated[
    str, Field(max_length=160, pattern=r"^\.github/workflows/[\w-][\w.-]*\.ya?ml$")
]
GithubID = Annotated[str, Field(pattern=r"^[1-9][0-9]{0,19}$")]
Branch = Annotated[str, Field(max_length=150, pattern=r"^[\w][\w./-]*$"), AfterValidator(safe_path)]
Issue = Literal[
    "dynamic_config",
    "invalid_config",
    "unsupported_framework",
    "missing_report",
    "dynamic_workflow",
    "scan_limit",
    "scan_failed",
    "missing_config",
    "unsafe_path",
]
Paths = Annotated[list[Relative], Field(max_length=32)]


class Closed(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class ReportLocation(Closed):
    format: Literal["allure", "playwright-json", "html", "junit"]
    path: Relative


class RootConfig(Closed):
    root: Relative
    framework: Literal["pytest", "playwright", "unknown"]
    workdir: Relative
    case_paths: Paths
    helper_paths: Paths = Field(default_factory=list)
    discovery: list[Annotated[str, Field(pattern=r"^[\w*?.-]{1,100}$")]] = Field(max_length=16)
    reports: list[ReportLocation] = Field(default_factory=list, max_length=16)
    preview_environment: str | None = Field(None, pattern=r"^[\w.-]{1,80}$")
    cleanup: Literal["unknown", "fixture", "tracked", "disposable", "read_only"] = "unknown"

    @model_validator(mode="after")
    def discovery_scope(self):
        if self.framework != "unknown" and (not self.discovery or not self.case_paths):
            raise ValueError("Specify discovery patterns and case paths")
        return self


class DetectedRoot(RootConfig):
    source: Literal["detected", "config", "manual"] = "detected"
    issues: list[Issue] = Field(default_factory=list, max_length=16)

    @model_validator(mode="after")
    def check_capabilities(self):
        issues = set(self.issues)
        if self.framework == "unknown":
            if not issues:
                issues.add("unsupported_framework")
        else:
            required = "allure" if self.framework == "pytest" else "playwright-json"
            if not any(report.format == required for report in self.reports):
                issues.add("missing_report")
        self.issues = sorted(issues)
        return self


def unique_roots(roots):
    if len({item.root for item in roots}) != len(roots):
        raise ValueError("Duplicate test root")
    return roots


Roots = Annotated[list[RootConfig], Field(max_length=32), AfterValidator(unique_roots)]


class Description(Closed):
    version: Literal[1]
    roots: Annotated[list[DetectedRoot], Field(max_length=32), AfterValidator(unique_roots)]
    workflows: list[Workflow] = Field(max_length=64)
    issues: list[Issue] = Field(default_factory=list, max_length=16)


class Inspection(Closed):
    github_id: GithubID
    branch: Branch
    workflow: Workflow
    event: Literal["push", "workflow_dispatch", "local"]
    commit_sha: str = Field(pattern="^[0-9a-f]{40}$")
    run_number: int = Field(ge=1, le=2**63 - 1)
    attempt: int = Field(ge=1, le=2**31 - 1)
    description: Description

    @model_validator(mode="after")
    def source(self):
        if self.commit_sha == "0" * 40 or self.workflow not in self.description.workflows:
            raise ValueError("Invalid commit or workflow")
        if any(root.source == "manual" for root in self.description.roots):
            raise ValueError("Manual corrections require a project owner")
        return self
