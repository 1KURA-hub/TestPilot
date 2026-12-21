COMPOSE = docker compose -f docker-compose.dev.yml
API = $(COMPOSE) exec -T api

.PHONY: dev down migrate seed test contract warm-cache
dev:
	$(COMPOSE) up -d --build --wait

down:
	$(COMPOSE) down

migrate:
	$(API) alembic upgrade head

test:
	# Keep the loopback health check live without sharing memory with both dev workers.
	$(COMPOSE) run --rm --no-deps -T api sh -ec 'uvicorn app.main:app --host 127.0.0.1 --port 8000 & exec python -m pytest -q'
	$(COMPOSE) exec -T worker python -m pytest -q -p no:cacheprovider tests/d9_browser.py

contract:
	$(COMPOSE) run --rm --no-deps -T api python -m app.export_contract /contract

seed:
	$(API) python -m seeds.full

warm-cache:
	$(API) python -m seeds.warm_cache

.PHONY: eval
MODE ?= mock
eval:
	$(COMPOSE) run --rm --no-deps -T -v "$(CURDIR)/eval:/eval" -e PYTHONPATH=/srv worker python /eval/run_eval.py --mode "$(MODE)"

.PHONY: create-user
create-user:
	$(COMPOSE) exec api python -m seeds.create_user

.PHONY: eval-flaky eval-repair
PYTHON ?= python3
eval-flaky:
	$(PYTHON) eval/flaky_eval.py
eval-repair:
	$(PYTHON) eval/repair_eval.py

.PHONY: eval-v4
eval-v4:
	PYTHONPATH=backend:backend/ci-kit $(PYTHON) eval/v4/evaluate.py
