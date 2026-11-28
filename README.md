<div align="center">

# ⚒ MockForge

### A self-hosted technical mock-interview studio, driven by a deterministic interview state machine

**System Design · Node.js/V8 internals · Linux/OS internals · Database engineering**

[![CI](https://github.com/alirh6/mockforge/actions/workflows/ci.yml/badge.svg?branch=main&style=flat-square)](https://github.com/alirh6/mockforge/actions/workflows/ci.yml)
[![Tests](https://img.shields.io/badge/tests-235%2F235-brightgreen?style=flat-square)](#-testing--verification)
[![Verification](https://img.shields.io/badge/e2e_checks-15%2F15-brightgreen?style=flat-square)](#-testing--verification)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict%20·%20zero%20any-3178C6?style=flat-square)](tsconfig.base.json)
[![Backend](https://img.shields.io/badge/Fastify-5-black?style=flat-square)](apps/api)
[![Frontend](https://img.shields.io/badge/React-19-61DAFB?style=flat-square)](apps/web)
[![Bundler](https://img.shields.io/badge/Vite-7-646CFF?style=flat-square)](apps/web)
[![Database](https://img.shields.io/badge/SQLite%20·%20Prisma-6-44B78B?style=flat-square)](packages/db)
[![Node](https://img.shields.io/badge/Node.js-%E2%89%A5%2020.10-339933?style=flat-square)](package.json)
[![Docker](https://img.shields.io/badge/Docker-live%20smoked-2496ED?style=flat-square)](#-docker)
[![License: MIT](https://img.shields.io/badge/license-MIT-green?style=flat-square)](LICENSE)
![Local-first](https://img.shields.io/badge/local--first-zero%20telemetry-success?style=flat-square)

**English** · [فارسی](README.fa.md)

</div>

---

Most AI "interviewers" are chatbots with a prompt. **MockForge is different by construction**: a deterministic finite-state machine owns the interview, not the model. Six phases with minimum/maximum candidate-turn budgets, keyword-signal transitions, and per-phase steering directives mean the conversation *always* reaches real depth — requirements clarification, high-level design, deep dives, failure modes, and a wrap-up — and a rubric-scored evaluation lands on every completed session. The LLM plays the interviewer; the state machine plays the senior engineer running the loop.

Everything is **local-first**: SQLite storage, AES-256-GCM-encrypted provider keys, real-time streaming over Server-Sent Events, and **zero telemetry of any kind**. Cloud LLM providers are optional; with [Ollama](https://ollama.com) the entire loop runs offline.

| Dashboard — drill library | Providers — encrypted key vault |
| :---: | :---: |
| ![Dashboard — drill library with 9 production-grade scenarios](docs/screenshots/dashboard.png) | ![Providers — AES-256-GCM encrypted endpoint configuration](docs/screenshots/providers.png) |

## ✨ Highlights

| | |
|---|---|
| 🎭 **FSM-driven interviewer** | 6 phases (`CLARIFICATION → HIGH_LEVEL_DESIGN → DEEP_DIVE → EDGE_CASES_AND_FAILURE_MODES → WRAP_UP → EVALUATED`) with per-phase turn budgets, keyword-signal transitions, steering directives, and a persisted phase audit trail per session *and* per turn. |
| 📊 **Structured evaluation** | Zod-validated rubric result (Technical Depth 30% · Scalability 20% · Edge Cases 30% · Communication 20%), strengths, weaknesses, and actionable takeaways — persisted transactionally on session finish. |
| ⚡ **Real-time SSE streaming** | Token-by-token replies with provider **failover**, exponential-backoff retries with jitter, stall detection, and client-side abort. Retries only before the first delta — once content streams, failures surface as terminal error events. |
| 🔐 **Secrets never touch disk in plaintext** | API keys are sealed as AES-256-GCM envelopes (`mfenc-v1.<iv>.<tag>.<ct>`) bound to their config row via associated data; the master key resolves from env → file → auto-generated, and is never returned by the API. |
| 🧠 **Token-budget context assembly** | Recent turns stay verbatim; older turns fold into a phase-annotated summary. The system prompt and the last turn are never dropped. |
| 📚 **9 production-grade drills** | A seeded scenario library across four tracks (System Design, Language Runtime, Operating Systems, Databases) — write-skew ledgers, 2.4B-row index portfolios, libuv starvation forensics, epoll at 200k sockets — plus free-form custom drills. |
| 🩺 **Production hygiene** | `/healthz` + `/readyz` probes (DB, migrations, drain state), 3-phase graceful shutdown, per-IP sliding-window rate limits, input sanitization, runtime metrics, non-root containers. |
| 🖥️ **A chat studio that renders** | GitHub-flavored markdown, code blocks with language badges, and Mermaid diagrams the interviewer draws — rendered with `react-markdown` and Mermaid v11 in strict mode. |

## 🏗 Architecture

```
┌───────────────────────────────────────────────────────────────┐
│  apps/web — React 19 · Vite 7 · Tailwind v4                   │
│    Dashboard · Chat Studio (SSE) · Provider Settings          │
├───────────────────────────────────────────────────────────────┤
│  apps/api — Fastify 5                                         │
│    routes → services → repositories                           │
│    session · FSM · context assembler · evaluation ·           │
│    orchestrator (failover) · metrics · rate limiter           │
├───────────────────────────────────────────────────────────────┤
│  packages/                                                    │
│    contracts  shared Zod schemas · FSM tables · retry         │
│    crypto     AES-256-GCM envelope engine                     │
│    config     provider registry + connectivity probe          │
│    db         Prisma 6 · SQLite (WAL) · migrations · seed     │
│    llm        OpenAI-compatible client · SSE parser · prompts │
└───────────────────────────────────────────────────────────────┘
```

**Deterministic state machine, not prompt vibes** — the phase engine (`decideNextPhase`) is a pure function over `(currentPhase, candidateTurns, plannedTurns, latestAnswer)`: transitions fire on keyword signals, are blocked below a phase's minimum turns, and are forced above its maximum. Every transition is written to an audit trail in the same SQLite transaction as the turn itself.

## 🚀 Quickstart

**Prerequisites:** Node.js ≥ 20.10. No database server, no cloud account.

```bash
npm install          # workspaces + Prisma client generation
cp .env.example .env # defaults are fine
npm run db:migrate   # apply migrations to SQLite
npm run db:seed      # 9 interview drills + preferences singleton

npm run dev:api      # terminal 1 — API on http://127.0.0.1:8787
npm run dev:web      # terminal 2 — UI on http://localhost:5173
```

Then: open `http://localhost:5173` → **Providers** → add an OpenAI-compatible endpoint (Ollama at `http://localhost:11434/v1` needs no key; OpenAI / Groq / Gemini take one) → set it as default → pick a drill → interview.

## 🐳 Docker

```bash
docker compose up -d --build
# one-time seed (the container runs migrations, not the seed):
docker compose exec api npx tsx packages/db/prisma/seed.ts
```

- UI at `http://localhost` — nginx serves the static build and reverse-proxies the API with SSE-safe buffering settings
- SQLite + master key persist in the `api-data` named volume
- Both images are multi-stage builds running **non-root**, wired with health checks and `init: true`

## 🎙 How an interview flows

```
CLARIFICATION ──▶ HIGH_LEVEL_DESIGN ──▶ DEEP_DIVE ──▶ EDGE_CASES ──▶ WRAP_UP ──▶ EVALUATED
   min 2 / max 3     min 2 / max 3        min 2 / max 4     min 1 / max 3
        ▲ keyword signals advance a phase early · turn budgets force progress ┘
```

1. **Create** — pick a drill or paste a custom scenario; the session opens in `CLARIFICATION`.
2. **Chat** — the interviewer streams its opening question over SSE; your answers feed the FSM, which advances (or steers) the phase and persists it on every turn.
3. **Finish** — `WRAP_UP` on the last turn, then finishing the session triggers the evaluation pipeline: the model returns a Zod-validated rubric, the weighted score is computed, everything lands in one transaction.
4. **Review** — score, strengths, weaknesses, takeaways; per-turn phase history is queryable via the REST API.

## 📡 API surface

Base URL (dev): `http://127.0.0.1:8787` · (Docker): `http://localhost/api/`

| Group | Endpoints |
|---|---|
| Health | `GET /healthz` · `GET /readyz` (DB + migrations + drain state) · `GET /health` |
| Providers | `POST/GET/PATCH/DELETE /api/llm-configs` · `POST /:id/default` · `POST /:id/validate` (probe) |
| Drills | `GET /api/topics` · `GET /api/topics/:slug` |
| Sessions | `POST/GET /api/sessions` · `POST /:id/turns` · `POST /:id/finish` · `POST /:id/evaluate` · `GET /:id/evaluation` |
| Streaming | `POST /api/sessions/:id/chat/stream` — SSE: `delta` / `status` (failover) / `done` (usage, model) / `error` |
| Metrics | `GET /api/metrics` |

Rate limiting: chat streaming 10/min/IP, session routes 30/min/IP — sliding window, `429` with `Retry-After` when exceeded.

## 🧪 Testing & verification

```bash
npm test           # 235/235 tests across 31 files (Vitest; sequential; jsdom for web)
npm run typecheck  # strict tsc gate for the backend workspace (apps/web gates inside build:web)
npm run build:web  # strict web typecheck + production Vite build with sourcemaps
npm run verify     # 15 end-to-end checks: env, crypto round-trip, DB health, seed, encryption-at-rest, gitignore
```

| Suite | Files | Tests |
|---|---:|---:|
| `apps/api` (integration + unit) | 11 | 62 |
| `apps/web` (component + unit) | 6 | 27 |
| `packages/config` | 4 | 39 |
| `packages/llm` | 4 | 50 |
| `packages/contracts` | 2 | 20 |
| `packages/db` | 3 | 20 |
| `packages/crypto` | 1 | 17 |
| **Total** | **31** | **235** |

Integration coverage includes real-socket SSE tests (with connection teardown), provider failover, rate limiting, FSM transitions across the full HTTP flow, and evaluation persistence — no test is skipped or weakened to keep the gate green.

## 🔐 Security model

- **At-rest encryption** — AES-256-GCM envelopes, key resolved from `MOCKFORGE_MASTER_KEY` → `MOCKFORGE_MASTER_KEY_FILE` → auto-generated `~/.mockforge/master.key` (mode 0600); tampered ciphertexts fail loudly, never silently.
- **Nothing leaves the machine** — no telemetry, no analytics, no CDN calls at runtime; outbound traffic exists only to the LLM endpoint *you* configure.
- **Prompt-injection hygiene** — the interviewer prompt forbids leaking rubrics/scores/instructions; user input is sanitized (control-character stripping) at the boundary; the FSM bounds the interviewer's scope.
- **Hardened runtime** — non-root containers, `/readyz` gates on migration state, graceful drain with deterministic cutoffs.

## 📖 Documentation

| Document | Contents |
|---|---|
| [`docs/OPERATIONS.md`](docs/OPERATIONS.md) · [`docs/OPERATIONS.fa.md`](docs/OPERATIONS.fa.md) | Complete operations guide (EN + FA): requirements, install, config reference, Docker, full API reference, DB management, troubleshooting |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | Layered architecture, request lifecycle, offline/network contract |
| [`docs/DATA-MODEL.md`](docs/DATA-MODEL.md) | ERD, integrity model, migration & rollback policy |

## 🤝 Contributing

PRs are welcome. The project enforces a few non-negotiables — see [CONTRIBUTING.md](CONTRIBUTING.md) for the full list: no stubs/TODOs, zero `any`, Zod at every boundary, failing tests are findings (never deleted to get green), and migrations are append-only.

## 📜 License

Released under the [MIT License](LICENSE) — © 2026 ali rahimpanah.

---

<div align="center">
<sub>Built as a 6-phase, checkpoint-gated engineering project — every phase independently reviewed, verified, and approved.<br/>235 tests · Docker live-smoked · zero cloud dependencies</sub>
</div>
