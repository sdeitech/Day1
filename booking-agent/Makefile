# Multi-Domain Booking Agent — TEST SYSTEM
.PHONY: help up down logs ps build rebuild migrate test test-backend test-frontend \
        seed psql health clean

help: ## Show this help
	@grep -E '^[a-zA-Z_-]+:.*?## .*$$' $(MAKEFILE_LIST) | \
	  awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-16s\033[0m %s\n", $$1, $$2}'

up: ## Build and start the whole stack
	cp -n .env.example .env || true
	docker compose up -d --build

down: ## Stop the stack
	docker compose down

clean: ## Stop the stack and delete the database volume
	docker compose down -v

build: ## Build images
	docker compose build

rebuild: ## Rebuild images from scratch
	docker compose build --no-cache

ps: ## Show service status
	docker compose ps

logs: ## Tail logs from every service
	docker compose logs -f

migrate: ## Apply database migrations
	docker compose run --rm migrate alembic upgrade head

test: test-backend test-frontend ## Run every test suite

test-backend: ## Run backend tests against booking_test
	docker compose run --rm \
	  -e DATABASE_URL=postgresql+psycopg2://booking:booking@db:5432/booking_test \
	  api pytest -q

test-frontend: ## Run frontend tests
	cd frontend && npm test

health: ## Check the API health endpoint
	curl -fsS http://localhost:8000/healthz | python3 -m json.tool

psql: ## Open a psql shell on the application database
	docker compose exec db psql -U booking -d booking
