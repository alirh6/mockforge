# MockForge — Data Model (Phase 1)

SQLite via Prisma. Schema: [`packages/db/prisma/schema.prisma`](../packages/db/prisma/schema.prisma).
Migration: `packages/db/prisma/migrations/20261101185711_init_phase1/migration.sql`.
Rollback SQL: `packages/db/prisma/rollbacks/0001_init.down.sql`.

## Entity-Relationship Overview

```mermaid
erDiagram
    USER_PREFERENCES ||--o{ LLM_CONFIG : "owns"
    USER_PREFERENCES |o--o| LLM_CONFIG : "default pointer"
    USER_PREFERENCES ||--o{ INTERVIEW_SESSION : "hosts"
    LLM_CONFIG ||--o{ INTERVIEW_SESSION : "used by (SetNull)"
    TOPIC_BANK ||--o{ INTERVIEW_SESSION : "seeds (SetNull)"
    INTERVIEW_SESSION ||--o{ TURN : "contains (Cascade)"
    INTERVIEW_SESSION ||--o| EVALUATION : "produces (Cascade)"
```

## Models

### user_preferences (UserPreferences)

Single-user local app → one well-known singleton row (`id = 'prefs_singleton'`,
created by the seed via `ensureDefaultPreferences`). Holds UI/speech
preferences (`theme`, `speechRecognitionLocale`, `textToSpeechEnabled`,
`sessionDefaultMode`) and the `defaultLlmConfigId` pointer.

- `defaultLlmConfigId` is `@unique` (1:1) with `ON DELETE SET NULL`, so
  removing a config never orphans the pointer.

### llm_configs (LlmConfig)

One row per configured OpenAI-compatible provider.

| Column | Notes |
| ------ | ----- |
| `provider` | `openai \| groq \| ollama \| custom` — validated by `llmProviderConfigDraftSchema` |
| `baseUrl` | normalized (trailing slash stripped, default ports removed) before persist |
| `apiKeyCipher` | `mfenc-v1.<iv>.<tag>.<ct>` AES-256-GCM envelope; **plaintext never persisted** |
| `apiKeyHint` | masked display form (`sk-••••3456`) |
| `model`, `temperature`, `topP`, `maxOutputTokens` | sampling contract for Phase 2 |
| `requestTimeoutMs`, `maxRetries` | resilience contract for Phase 2 failover |
| `lastValidatedAt/Status/Detail` | result of the latest compatibility probe |

Constraints: `UNIQUE(preferencesId, label)`. Deletion: configs are owned by
preferences (`ON DELETE CASCADE`).

### interview_sessions (InterviewSession)

| Column | Notes |
| ------ | ----- |
| `track` | `SYSTEM_DESIGN \| LANGUAGE_RUNTIME \| OPERATING_SYSTEMS \| DATABASES` |
| `difficulty` | `JUNIOR \| MID \| SENIOR \| STAFF` |
| `mode` | `VOICE \| TEXT` |
| `status` | `CREATED \| IN_PROGRESS \| PAUSED \| COMPLETED \| ABORTED \| FAILED` |
| `scenarioPrompt` | immutable snapshot of the drill prompt at session start |
| `totalScore` | weighted 4-pillar result (0–100), written at evaluation time |

Indexes: `(preferencesId, startedAt)` drives history views; `(track, status)`
drives dashboard filters. References: preferences (CASCADE), llmConfig
(SET NULL — history survives config deletion), topic (SET NULL).

### turns (Turn)

One dialogue utterance. `turnIndex` is a zero-based ordinal;
`UNIQUE(sessionId, turnIndex)` makes append ordering race-proof and doubles as
the access index for transcript rendering. `role` ∈ `USER | ASSISTANT |
SYSTEM`. `payloadJson` holds validated JSON (token usage, audio metrics:
duration/wpm/filler count, model, finish reason). `durationMs` and
`transcript` feed the Phase 5 articulation analytics. Cascades with its
session.

### evaluations (Evaluation)

1:1 with a session (`sessionId @unique`). Four pillar scores
(`depthScore`, `edgeCaseScore`, `scalabilityScore`, `articulationScore`,
each 0–100) plus `overallScore` — computed by
`computeOverallScore` with weights depth 0.30 / edge cases 0.20 /
scalability 0.30 / articulation 0.20. `strengthsJson` (string[]) and
`gapsJson` (`GapItem[]`: area, severity, observation, recommendation,
relatedTurnIndex) form the gap breakdown; `mermaidCode` stores the Phase 3
diagram synthesis. Cascades with its session.

### topic_bank (TopicBank)

The drill library. `slug @unique` is the natural key used by the idempotent
seed. `prompt` is the candidate-facing briefing; `systemPromptSeed` is the
interviewer-behavior contract consumed by the Phase 2 prompt builder;
`probingQuestionsJson` and `evaluationFocusJson` (per-pillar rubric anchors)
feed Phase 3 grading. Index `(track, difficulty, sortOrder)` serves library
browsing. `isArchived` soft-hides without breaking session history.

## Enum enforcement strategy

SQLite has no ENUM type and Prisma's SQLite connector does not emit CHECK
constraints. The contract: every categorical column is TEXT, its value set is
defined once in `@mockforge/contracts` (Zod), and **all** writes flow through
service-layer validation — there is exactly one write boundary per model.
JSON TEXT columns are additionally validated on read via `parseJsonField`,
so a corrupted payload raises a typed `JsonFieldError` instead of leaking
malformed shapes into Phase 3/5 consumers.

## Pragmas & runtime posture

- `journal_mode=WAL` — persistent in the database file; concurrent readers
  with a single writer **per database, across all processes and
  connections**; crash-safe.
- `foreign_keys=ON` — per-connection. Prisma's SQLite engine enables
  foreign-key enforcement by default on every connection it creates;
  `configureSqlitePragmas` re-issues the pragma as defense-in-depth and
  `getDatabaseHealth` asserts it. Enforcement is verified behaviorally per
  connection (two independent clients; P2003 on violation, cascade on
  delete) in `packages/db/test/foreign-keys.int.test.ts`.
- `connection_limit=1` — removes **intra-process** connection-pool
  contention only. It does **not** eliminate `SQLITE_BUSY`: other processes
  (API server, seed, `prisma studio`, verification scripts) open their own
  connections, and WAL permits exactly one writer at a time.
- `busy_timeout=5000` — **bounds** cross-process writer contention rather
  than removing it: a blocked writer waits up to 5 seconds and then fails
  (observed as Prisma error `P1008`, rooted in SQLITE_BUSY). Keep write
  transactions short; Phase 2's server must not hold long write
  transactions.
- `synchronous=NORMAL` — latency/durability balance appropriate for a
  local-first product (safe with WAL).

## Scale & integrity rationale

- Cuid v1 ids: collision-free, time-sortable, no coordination needed.
- Unique indexes double as query indexes for their leading columns (turns by
  session, configs by owner).
- Deletion semantics are deliberate: user data destruction paths (delete
  session / delete everything) cascade; reference deletions (config, topic)
  preserve session history via SET NULL.
- JSON payloads keep per-turn telemetry schema-flexible across phases while
  remaining validated; anything queried in Phase 5 dashboards is promoted to
  a real column at that point (one forward migration).

## Migration & rollback procedure

Prisma 6.19.3 has **no first-class "un-apply"**. Three distinct situations
must not be confused:

### A. Reverting an applied schema change (destructive to data)

Use this when a migration is **already applied** and you need the schema
back (typically to re-apply a fixed migration). Back up the database first
(see *Secrets, key storage & backups*) — the down-migration drops tables.

```bash
npm run db:rollback:phase1
```

This single script runs two explicit steps:

1. `prisma db execute --file packages/db/prisma/rollbacks/0001_init.down.sql`
   — drops all application tables in FK-safe order. **All data is lost.**
2. `prisma db execute --file packages/db/prisma/rollbacks/0001_init.journal-cleanup.sql`
   — deletes the migration's row from `_prisma_migrations`. Without this,
   the journal would claim the migration is applied while the schema is
   empty (a drift `prisma migrate dev` would flag).

Afterwards the database and journal are pristine; `npm run db:deploy`
re-applies the (fixed) migration. The officially supported alternative to
steps 1–2 is `prisma migrate reset --force` (drop + replay all migrations).
The whole procedure is demonstrated empirically by `npm run db:rollback:demo`
on a disposable database — never run destructive steps against data you
cannot restore.

### B. Recovering a FAILED migration (do not confuse with A)

If `migrate deploy`/`migrate dev` fails **mid-migration** (partially
applied), inspect and fix the cause, then record the outcome with:

```bash
npx prisma migrate resolve --rolled-back <migration-name> \
  --schema packages/db/prisma/schema.prisma   # journal: may be attempted again
npx prisma migrate resolve --applied <migration-name> \
  --schema packages/db/prisma/schema.prisma   # journal: steps completed manually
```

`resolve --rolled-back` is **only valid for migrations in a failed state**:
verified on Prisma 6.19.3, running it against a successfully applied
migration is refused with error `P3012` ("cannot be rolled back because it
is not in a failed state"). It is never the way to undo an applied change —
that is procedure A.

### C. Conventions

Rollback files live under `packages/db/prisma/rollbacks/` — deliberately
outside `prisma/migrations/`, which Prisma scans strictly for
`migration.sql` (a stray subdirectory breaks `migrate deploy`). Each future
migration ships a paired down-migration and journal-cleanup file, generated
with `prisma migrate diff --from-url <db> --to-... --script` and reviewed by
hand.

## Secrets, key storage & backups

### Where things live

| Artifact | Location | Required to decrypt stored API keys? |
| -------- | -------- | ------------------------------------ |
| Database | `packages/db/prisma/dev.db` (+ transient `-wal`/`-shm` sidecars) | yes |
| Master key | `~/.mockforge/master.key` by default; or `MOCKFORGE_MASTER_KEY` / `MOCKFORGE_MASTER_KEY_FILE` | yes |
| Plaintext API keys | **nowhere on disk** — only in memory during use | — |

Key and database are separate artifacts, both needed to recover encrypted
provider keys. Interview content, sessions, turns, evaluations, and topics
are stored in plaintext in the database and are unaffected by key loss.

### If the master key is lost

Every `apiKeyCipher` becomes undecryptable: AES-256-GCM authentication
fails loudly (never silent garbage). The configuration service maps this to
`DECRYPTION_FAILED` with the remediation "re-enter the key" — verified by an
automated test (`packages/config/test/service.int.test.ts`). Recovery is:
restore the key from backup, or re-enter provider API keys.

### Backing up and restoring

1. **Stop writers** (close the app/API; `$disconnect` clients) so the WAL is
   checkpointed.
2. Copy **both** artifacts: the database file (include `-wal`/`-shm` if
   present) and the master key file — or record the `MOCKFORGE_MASTER_KEY`
   value in a password manager instead of a file.
3. Restore = put both back. On POSIX, restore the key file with mode 0600.
   If the restored database meets a *different* key, stored API keys fail
   authentication by design — restore the matching key or re-enter keys.

### Version-control hygiene (automated)

`.gitignore` excludes `.env`, `*.key`, `*.db`, `*.db-wal`, `*.db-shm`,
`*.db-journal`, and `node_modules/`. This repository has no git history yet
(nothing has ever been tracked); the pattern set is asserted on every
`npm run verify` run (check 15). The master key's default location is
outside the repository. Note: POSIX mode 0600 on the key file is
best-effort on Windows.

### Secrets in output

No code path prints plaintext secrets: verification reports the key's
source and path only; service views expose a masked hint (`sk-••••3456`);
probe errors never include the key; tests assert plaintext absence in
ciphertexts, probe results, and error payloads.
