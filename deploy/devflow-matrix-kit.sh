#!/bin/bash
set -euo pipefail
export COPYFILE_DISABLE=1
dir=$(mktemp -d)
cp eval/devflow/{matrix.py,capture.ts,scenarios.py,evidence.py} backend/app/services/impact.py "$dir"
# Use the actual server classifier without importing the API or database in Actions.
{
  echo 'import base64, re'
  echo 'from typing import Literal'
  echo 'from pydantic import BaseModel, Field'
  sed -n '/^_CREDENTIAL = /,/^def screenshot(/{ /^def screenshot(/!p; }' backend/app/services/report.py
  sed -n '/^class Trial(/,/^def parse(/{ /^def parse(/!p; }' backend/app/services/ci.py
} >"$dir/triage.py"
bundle=$(tar -czf - -C "$dir" matrix.py capture.ts scenarios.py evidence.py impact.py triage.py -C "$PWD/backend" aitp_protocol/{__init__,snapshot,inspection,builds}.py -C "$PWD/backend/ci-kit" aitp_ci/{__init__,adapters,agent,allure,cli,indexer,inspection,llm_gateway,regression,sync,verify}.py aitp_ci/{ast,guard}.cjs | base64 | tr -d '\n')
(( ${#bundle} < 78000 ))
echo "$dir ${#bundle}"
if [[ ${1:-} == --check ]]; then
  printf %s "$bundle" | base64 -d | tar xz -C "$dir"
  exit
fi
args=(-R 1KURA-hub/devflow-test -e aitp-native)
printf %s "${bundle:0:36000}" | gh secret set MATRIX_A "${args[@]}"
printf %s "${bundle:36000}" | gh secret set MATRIX_B "${args[@]}"
