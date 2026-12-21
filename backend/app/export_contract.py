from aitp_protocol import RepairOps
import json
import sys
from pathlib import Path

from app.main import app
from app.schemas.dsl import CaseDSL


def export(directory: Path):
    directory.mkdir(parents=True, exist_ok=True)
    documents = {
        "openapi.json": app.openapi(),
        "repair_ops.schema.json": RepairOps.model_json_schema(),
        "dsl.schema.json": {
            "$schema": "https://json-schema.org/draft/2020-12/schema",
            **CaseDSL.model_json_schema(by_alias=True),
        },
    }
    for name, schema in documents.items():
        output = json.dumps(schema, ensure_ascii=False, indent=2, sort_keys=True)
        (directory / name).write_text(output + "\n", encoding="utf-8")
        print(f"Exported {name}")


if __name__ == "__main__":
    export(Path(sys.argv[1]))
