#!/bin/bash
set -euo pipefail
export COPYFILE_DISABLE=1
args=(-R 1KURA-hub/devflow-test -e aitp-native)
bundle=$(tar -czf - -C "$PWD/eval/devflow" cloud.py evidence.py -C "$PWD/backend" aitp_protocol/{__init__,snapshot,inspection,builds}.py -C "$PWD/backend/ci-kit" aitp_ci/{__init__,adapters,agent,allure,cli,indexer,inspection,llm_gateway,regression,repair,shared,sync,verify}.py aitp_ci/{ast,guard}.cjs | base64 | tr -d '\n')
(( ${#bundle} < 76000 ))
printf %s "${bundle:0:30000}" | gh secret set KIT_A "${args[@]}"
printf %s "${bundle:30000}" | gh secret set KIT_B "${args[@]}"
