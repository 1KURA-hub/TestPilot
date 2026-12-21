"""The same closed wire format is used by the CI package and the API."""

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from .inspection import Relative


class Op(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    op: Literal["replace_locator", "wait_for_visible"]
    file: str = Field(pattern=r"^tests/([A-Za-z0-9_-]+/)*[A-Za-z0-9_.-]+\.(spec|test)\.ts$")
    line: int = Field(ge=1)
    fingerprint: str = Field(pattern="^[a-f0-9]{64}$")
    strategy: Literal["button", "label", "testid", "text", "placeholder", "original"]
    value: str = Field(max_length=120)
    within: str | None = Field(max_length=80)

    @model_validator(mode="after")
    def valid(self):
        if self.op == "wait_for_visible":
            if self.strategy != "original" or self.value or self.within:
                raise ValueError("Wait only on the original locator")
        elif self.strategy == "original" or not self.value.strip():
            raise ValueError("Replacement required")
        return self


class ScopedOp(Op):
    file: Relative
    symbol: str = Field(pattern=r"^[0-9]+-[a-f0-9]{64}$")


class RepairOps(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    ops: list[Op | ScopedOp] = Field(min_length=1, max_length=3)


def strict_schema(model):
    def visit(node):
        if isinstance(node, list):
            return [visit(x) for x in node]
        if not isinstance(node, dict):
            return node
        if node.get("type") == "object":
            if "properties" not in node:
                raise ValueError("Free-form objects are unsupported")
            node.update(required=list(node["properties"]), additionalProperties=False)
        return {
            k: visit(v)
            for k, v in node.items()
            if k not in ("default", "title") or isinstance(v, dict)
        }

    return visit(model.model_json_schema())
