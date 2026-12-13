# AI Website Manager

Local-first, multi-website AI management and automation platform.

- **Frontend:** Next.js dashboard (`http://localhost:3000`)
- **Backend:** NestJS API (`http://localhost:8000`, docs at `/docs` when enabled)
- **Workers:** BullMQ consumers in `apps/worker`
- **Data:** PostgreSQL 16, Redis 7 (Docker Compose)

The full product specification is in [`plan.md`](./plan.md).

## Requirements

- Node.js 24 (see `.nvmrc`)
- pnpm 12
- Docker (for PostgreSQL, Redis, Mailpit)

## Quick start

```bash
pnpm install
docker compose up -d postgres redis mailpit
cp .env.example .env
pnpm build
pnpm db:migrate
pnpm db:seed
pnpm dev
```

`pnpm build` must run before seeding because `pnpm db:seed` imports the built workspace
packages.

Then open:

- Dashboard: http://localhost:3000
- API health: http://localhost:8000/api/v1/health

`pnpm db:seed` seeds baseline data and a local admin. Log in with the admin credentials it
prints at seed time (defaults `admin@local.test` / `Admin12345678!`, override with
`SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD`), and change the password after the first login.

## Workspace layout

```
apps/
  frontend/    Next.js dashboard
  backend/     NestJS API
  worker/      Background workers (BullMQ)
packages/
  shared/             Shared types, config schema, error codes, enums
  database/           Prisma schema, migrations, seed, client
  remote-connectors/  Remote source connectors (SFTP, FTPS, local)
  security/           Path jail, secret encryption and secret store
  site-sync/          Site workspace, Git and sync engine
  task-engine/        Task state machine, cron, retry and contracts
```

## Common commands

| Command | Description |
|---------|-------------|
| `pnpm dev` | Run all apps in development |
| `pnpm build` | Build every workspace |
| `pnpm lint` | Lint every workspace |
| `pnpm typecheck` | Type-check every workspace |
| `pnpm test` | Run the test suites |
| `pnpm db:migrate` | Apply Prisma migrations |
| `pnpm db:seed` | Seed baseline data |
| `pnpm db:studio` | Open Prisma Studio |

The dev SFTP server from `docker-compose.yml` (profile-free) listens on port 2223 with user
`deploy` / password `deploy` and root `/upload` (container path `/home/deploy/upload`) for
manual connector testing.

## Milestones

M0 Foundation → M1 Auth/tenancy → M2 Websites → M3 SFTP sync/Git → M4 Tasks/scheduler →
M5 OpenCode adapter → M6 SEO audit (**MVP**) → M7 Google → M8 UI audit → M9 Product research →
M10 Approval/deployment → M11 Hardening.
