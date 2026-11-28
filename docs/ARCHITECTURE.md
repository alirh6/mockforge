# MockForge — Architecture

Self-hosted, local-first technical mock interview studio. This document records
the Phase 1 architecture: the system blueprint, layering rules, and the
engineering decisions behind them.

## Phase Map

| Phase | Scope | Status |
| ----- | ----- | ------ |
| 1 | Architecture, domain models, SQLite schema, migrations, configuration + encryption engine, seed data | **Approved** |
| 2 | Backend core & LLM orchestration (Fastify API, SSE streaming, failover, token tracking) | **Approved (live smoke verified)** |
| 3 | Frontend web client & chat UI (React + Vite + Tailwind, dashboard, SSE chat studio, provider settings) | **Delivered (this review)** |
| 4 | Assessment engine & domain logic (4-pillar rubric, Mermaid synthesis, gap analysis) | Not started |
| 5 | Analytics dashboard & persistence (radar charts, transcripts, skill-gap tracking) | Not started |
| 6 | Containerization & local orchestration (Dockerfile, compose, health checks, integration tests) | Not started |

## Offline & Network Contract

This is the authoritative statement of what runs where. Every phase must
conform to it; documentation and UI copy must not overstate it.

1. **Local application.** All MockForge application data (SQLite database,
   encryption master key) and the application backend (Phase 2 API server)
   run locally on the host machine. No MockForge-controlled cloud service is
   involved at any phase.
2. **Cloud LLM providers are optional.** Selecting a cloud provider (OpenAI,
   Groq, or any hosted `custom` gateway) requires internet access, transmits
   interview content and transcripts to that provider, and may incur charges
   on the user's account. No MockForge feature requires a cloud provider.
3. **Fully local LLM path.** A local OpenAI-compatible runtime (provider
   `ollama`, default `http://localhost:11434/v1`; or any local `custom`
   gateway such as LM Studio or vLLM) can drive the entire product without a
   cloud account. The connectivity probe targets the configured local
   endpoint only.
4. **Browser speech is NOT guaranteed offline.** The Web Speech API
   (planned Phase 4) has browser-dependent engine availability, and major
   browsers commonly route recognition audio to a cloud speech service.
   Documentation and UI must never describe browser speech recognition as
   guaranteed offline or private.
5. **Phase 4 obligations.** The interactive studio must ship (a) a reliable
   text-only interaction path as the default and fallback, and (b) explicit
   capability detection for any speech option — API presence, permission
   state, and runtime failure handling — with graceful degradation to text.
   Text input must never depend on speech features being available.

## System Blueprint

```
mockforg/
├── package.json                  # npm workspaces root; scripts (migrate/seed/test/verify/build:web/dev:*)
├── tsconfig.base.json            # strict shared compiler options (ES2022, Bundler resolution)
├── tsconfig.json                 # repo-wide typecheck project (paths -> package sources; apps/web typechecks itself)
├── vitest.config.ts              # single test runner config; SQLite-safe sequential files
├── .env / .env.example           # DATABASE_URL, optional master key, log level
├── scripts/
│   ├── verify-phase1.ts          # 15-check end-to-end verification (npm run verify)
│   ├── verify-rollback-procedure.ts # replays the documented rollback on a disposable DB
│   └── test/global-setup.ts      # rebuilds integration DB from migrations before tests
├── docs/
│   ├── ARCHITECTURE.md           # this file
│   └── DATA-MODEL.md             # ERD, integrity model, rollback procedure
├── apps/
│   ├── api/                      # @mockforge/api — Fastify server (Phase 2)
│   │   ├── src/routes/           #   health, llm-configs, topics, sessions, chat (SSE)
│   │   ├── src/services/         #   session service, LLM orchestrator (failover)
│   │   ├── src/repositories/     #   session + topic persistence
│   │   └── test/                 #   API integration suites (fastify.inject)
│   └── web/                      # @mockforge/web — React + Vite + Tailwind client (Phase 3)
│       ├── src/lib/              #   typed API client + SSE stream consumer
│       ├── src/components/       #   dashboard, chat studio (markdown/mermaid), provider settings
│       └── test/                 #   unit + component suites (vitest, jsdom, RTL)
└── packages/
    ├── contracts/                # @mockforge/contracts — enums, Zod DTOs, shared retry policy
    ├── crypto/                   # @mockforge/crypto — AES-256-GCM (node:crypto only)
    ├── db/                       # @mockforge/db — Prisma schema + client + seed
    ├── config/                   # @mockforge/config — configuration engine + probe
    └── llm/                      # @mockforge/llm — OpenAI-compatible client, SSE parser, prompts
```

Planned additions (later phases, intentionally absent now): `apps/api` (Phase 2,
Fastify + SSE), `apps/web` (Phase 4, Next.js), `packages/analytics` (Phase 5),
deploy/ (Phase 6).

## Layering Rules

```
contracts  <-  crypto   <-  db
    ^            ^          ^
    └─────── config ────────┘
                 ^
             apps/api (P2)  ->  apps/web (P4)
```

- `contracts` is pure domain data + validation + shared pure logic (retry policy).
  Zero I/O, zero Node built-ins.
- `crypto` depends only on `node:crypto`/`fs`. No framework, no DB.
- `db` owns persistence (Prisma). It exposes a client factory, health checks,
  JSON codecs, and test support — nothing about HTTP or LLMs.
- `config` composes the three: validation from `contracts`, encryption from
  `crypto`, persistence from `db`. It is decoupled from any LLM SDK; the only
  networking is an injectable fetch in the probe.
- `llm` is the transport layer: one OpenAI-compatible client (streaming SSE,
  retry/backoff, token accounting) plus the hardcoded interviewer prompts. It
  depends on `contracts` only — never on `db` or `config`.
- `apps/api` (Phase 2) composes `config` + `db` + `llm` behind Fastify routes
  (controllers → services → repositories).
- `apps/web` (Phase 3) is a React + Vite + Tailwind client that talks to the
  Fastify API over the loopback only. Vite + a plain SPA was chosen over
  Next.js: the backend already owns routing/streaming, and a static client
  keeps the deployment surface local-first (static files, no SSR runtime).
- Downward imports only. Phase 4's assessment engine will consume `db` +
  `contracts`; the web client will gain its views behind the same API.

## Key Decisions

1. **Prisma over Drizzle (SQLite).** First-class migration tooling
   (`migrate dev/deploy`, shadow DB, `migrate resolve --rolled-back`), a
   heavily-typed generated client, and a seed convention. Rollback SQL is
   generated per migration into `prisma/rollbacks/` (see DATA-MODEL.md).
2. **Enum strategy.** SQLite has no ENUM and Prisma's SQLite connector emits
   no CHECK constraints. Every categorical column is TEXT, and its allowed
   values live in `contracts` and are enforced at the single write boundary
   (service layer + Zod). Read paths re-validate JSON columns through codecs
   (`parseJsonField`), so drift surfaces as typed errors, not silent garbage.
3. **JSON-in-TEXT columns.** Prisma's SQLite connector has no `Json` type.
   Structured payloads (token usage, audio metrics, rubric anchors, tags) are
   stored as validated JSON TEXT — flexible for Phase 3/5 analytics without a
   migration per field, with schema-validated reads.
4. **Single SQLite connection per client.** `createPrismaClient` pins
   `connection_limit=1` on `file:` URLs. SQLite pragmas such as
   `foreign_keys` are per-connection; pinning the pool makes the startup
   pragmas authoritative. This removes **intra-process** pool contention
   only — it does not eliminate `SQLITE_BUSY`: every other process (the API
   server, seed, `prisma studio`, verification scripts) opens its own
   connection(s), and WAL still allows exactly one writer at a time.
   Cross-process writer contention is bounded, not removed: a blocked writer
   waits up to `busy_timeout` (5000ms) and then fails (observed as Prisma
   `P1008`, rooted in SQLITE_BUSY — demonstrated with two concurrent
   clients). Foreign-key enforcement is verified per connection by
   `packages/db/test/foreign-keys.int.test.ts`; Prisma's SQLite engine
   enables FKs by default, and the explicit pragma plus the health-check
   assertion are defense-in-depth.
5. **AES-256-GCM envelope secrets.** API keys are encrypted with a random
   96-bit IV per write and a 128-bit auth tag (`mfenc-v1.<iv>.<tag>.<ct>`),
   with associated data binding each ciphertext to its config row
   (`mf:llm-config:<id>`) — ciphertexts cannot be transplanted between rows.
   Master key resolution: env var → key file (~/.mockforge/master.key,
   generated with mode 0600) → explicit opt-out. Plaintext keys never touch
   the database; views expose only a masked hint (`sk-••••3456`).
6. **Probe-based provider compatibility.** "OpenAI/Groq/Ollama compatible" is
   verified, not assumed: the probe calls `GET {baseUrl}/models` with bearer
   auth when the preset requires it, classifies the response (auth failure,
   not found, rate limited, upstream error, timeout, unreachable,
   non-OpenAI body), and retries only transient failures with backoff +
   jitter. Probe results are persisted on the config row.
7. **Source-package strategy.** Workspace packages export their TypeScript
   entrypoints directly; all execution flows through `tsx`/`vitest`, and the
   repo-wide `tsc --noEmit` project is the compile gate. Bundled builds are
   introduced with containerization in Phase 6, where they are verifiable.
8. **Retry policy lives once.** `executeWithRetry` (exponential backoff,
   bounded by `maxDelayMs`, randomized jitter, `shouldRetry` classification)
   is used by the probe now and will back the Phase 2 LLM failover.

## Data Integrity & Scale Notes

- **Turn ordinality** is guarded by `UNIQUE(sessionId, turnIndex)`; evaluation
  is 1:1 via `UNIQUE(sessionId)`; `(preferencesId, label)` is unique per owner.
- **Deletion semantics are explicit**: sessions cascade to turns/evaluations;
  deleting an LLM config or topic nulls references on sessions (history is
  preserved); deleting preferences cascades everything (single-user app).
- **Hot paths are indexed**: `(preferencesId, startedAt)` for history queries,
  `(track, status)` for session lists, `(track, difficulty, sortOrder)` for
  topic browsing; the unique indexes double as lookup indexes for their
  leading columns (SQLite uses them as such).
- **Snapshot discipline**: `InterviewSession.scenarioPrompt` freezes the drill
  at session start so later topic edits never mutate recorded history.
- **Numbers**: 9 seeded drills × ~10 probing questions × 4 rubric anchors ≈
  360 rubric data points ready for the Phase 3 grader.

## Testing Strategy

- Unit: envelope crypto (round-trip, tamper, key length, AAD), provider
  validation/normalization, retry policy, env loading.
- Integration: relational integrity (P2002/P2003), cascades, set-null,
  JSON codecs, seed idempotency + coverage, config service with
  encryption-at-rest verified through raw SQL reads, probe classification
  with stubbed fetch.
- Verification: `npm run verify` — 15 end-to-end checks (env, key, crypto,
  DB health incl. WAL + FK, migrations, seed, config engine, cleanup,
  version-control secret hygiene) with a non-zero exit code on any failure.
- Rollback demonstration: `npm run db:rollback:demo` replays the documented
  rollback procedure on a disposable database (never developer data) and
  proves empirically what `prisma migrate resolve --rolled-back` does and
  does not do (see docs/DATA-MODEL.md).
- Foreign-key enforcement per connection:
  `packages/db/test/foreign-keys.int.test.ts` (two independent clients,
  behavioral P2003 + cascade assertions).
