"""Shared by the JSON Schema export and case request/response models."""

from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, RootModel, StringConstraints

NonEmpty = Annotated[str, StringConstraints(min_length=1, pattern=r"\S")]
CaseType = Literal["api", "ui"]


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class HttpRequest(StrictModel):
    method: Literal["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]
    path: Annotated[str, Field(pattern=r"^/[^/\\]|^/$")]
    headers: dict[str, str] = Field(default_factory=dict)
    json_body: Any = Field(default=None, alias="json")


class Extract(StrictModel):
    var: NonEmpty
    source: Literal["body", "header"] = Field(alias="from")
    expr: NonEmpty


class StatusAssertion(StrictModel):
    type: Literal["status"]
    eq: Annotated[int, Field(ge=100, le=599)] | Annotated[str, Field(pattern=r"^\{\{[^{}]+\}\}$")]


class JsonPathAssertion(StrictModel):
    type: Literal["jsonpath"]
    expr: NonEmpty
    op: Literal["eq", "ne", "gt", "gte", "lt", "lte", "contains"]
    value: Any


class SchemaAssertion(StrictModel):
    type: Literal["schema"]
    ref: Annotated[str, Field(pattern=r"^#/components/schemas/[^/]+$")]


class LatencyAssertion(StrictModel):
    type: Literal["latency_ms"]
    op: Literal["lt", "lte", "gt", "gte"]
    value: Annotated[int, Field(ge=0)]


Assertion = Annotated[
    StatusAssertion | JsonPathAssertion | SchemaAssertion | LatencyAssertion,
    Field(discriminator="type"),
]


class HttpStep(StrictModel):
    id: NonEmpty
    kind: Literal["http"]
    name: NonEmpty
    request: HttpRequest
    extract: list[Extract] = Field(default_factory=list)
    assertions: list[Assertion] = Field(alias="assert", min_length=1)


class Locator(StrictModel):
    strategy: Literal["testid", "role", "text", "css"]
    value: NonEmpty


class Goto(StrictModel):
    kind: Literal["goto"]
    url: NonEmpty


class Fill(StrictModel):
    kind: Literal["fill"]
    locator: Locator
    value: str
    intent: NonEmpty


class Click(StrictModel):
    kind: Literal["click"]
    locator: Locator
    intent: NonEmpty


class ExpectText(StrictModel):
    kind: Literal["expect_text"]
    locator: Locator
    contains: NonEmpty


class ExpectVisible(StrictModel):
    kind: Literal["expect_visible"]
    locator: Locator


UiStep = Annotated[Goto | Fill | Click | ExpectText | ExpectVisible, Field(discriminator="kind")]
HttpSteps = Annotated[list[HttpStep], Field(min_length=1)]
UiSteps = Annotated[list[UiStep], Field(min_length=1)]


class ApiCase(StrictModel):
    case_type: Literal["api"]
    steps: HttpSteps


class UiCase(StrictModel):
    case_type: Literal["ui"]
    steps: UiSteps


class CaseDSL(RootModel[Annotated[ApiCase | UiCase, Field(discriminator="case_type")]]):
    """Variables resolve in order: extracts, data.*, expect.*, env.*, built-ins.

    Built-ins: $uuid, $timestamp, $randint(a,b), $faker.phone.
    """
