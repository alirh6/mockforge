# Contributing to MockForge

Thank you for considering a contribution. This project was built to a strict engineering standard and contributions are expected to uphold it.

## Ground rules (non-negotiable)

1. **No stubs, no TODOs, no `any`.** Every code path must be real, typed, and production-ready. TypeScript strict mode is on, with `noUncheckedIndexedAccess` and `verbatimModuleSyntax`.
2. **Validate at every boundary.** External input is parsed with Zod at the route layer. JSON columns are parsed with schemas — never trusted as strings.
3. **Never weaken a failing test.** A red test is a finding. Fix the code, or document precisely why the assertion was wrong — deleting or skipping tests to reach green is rejected in review.
4. **Respect the workspace gates.** The root `tsc` gate deliberately excludes `apps/web` (DOM/JSX lib separation); the web app is typechecked inside `npm run build:web`. Don't "unify" them. Keep `vite` on `^7` — a second hoisted copy breaks plugin types.
5. **Migrations are append-only.** Never edit an applied migration. Rollback SQL lives in `packages/db/prisma/rollbacks/`, never inside `prisma/migrations/`.
6. **Secrets stay local.** Never commit `.env`, `*.key`, `*.db*`, or any credential. The 15th `npm run verify` check asserts the ignore patterns.

## Development workflow

```bash
npm install          # workspaces + Prisma client
cp .env.example .env
npm run db:migrate   # SQLite migrations
npm run db:seed      # drill library

npm run dev:api      # http://127.0.0.1:8787
npm run dev:web      # http://localhost:5173
```

## Before opening a PR

Run the full gate and include the results in your PR description:

```bash
npm run typecheck    # must exit 0
npm test             # must stay 235/235 (or explain intentional changes)
npm run build:web    # must exit 0
npm run verify       # must stay 15/15
```

## Pull request checklist

- [ ] Typecheck, tests, web build, and verify all pass (paste output)
- [ ] New behavior has tests; changed behavior has updated tests
- [ ] No secrets, DB files, or local artifacts are introduced
- [ ] Documentation (`README.md` / `README.fa.md` / `docs/`) updated when behavior changes
- [ ] Commit messages are imperative and descriptive ("Add X", "Fix Y")

## Reporting bugs

Open an issue with: what you did, what you expected, what happened, and the relevant log excerpt. Include your Node.js version and whether you run via Docker or natively. Remove anything secret before pasting logs.

## Reporting security issues

See [SECURITY.md](SECURITY.md). Please do not open public issues for security problems.
