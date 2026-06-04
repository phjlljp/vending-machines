# Convenience wrappers over the npm scripts (the source of truth).
.PHONY: install dev run build start lint format typecheck test migrate seed docker-build docker-run

install:
	npm install

dev:
	npm run dev

# `make run` = production build + serve (matches the M0 acceptance criteria).
run: build start

build:
	npm run build

start:
	npm start

lint:
	npm run lint

format:
	npm run format

typecheck:
	npm run typecheck

test:
	npm test

migrate:
	npm run db:migrate

seed:
	npm run db:seed

docker-build:
	docker build -t vending-platform .

docker-run:
	docker run --rm -p 3000:3000 vending-platform
