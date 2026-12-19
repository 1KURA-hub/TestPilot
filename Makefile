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
	$(API) python -m pytest -q

contract:
	$(COMPOSE) run --rm --no-deps -T api python -m app.export_contract /contract

seed:
	$(API) python -m seeds.full

warm-cache:
	$(API) python -m seeds.warm_cache
