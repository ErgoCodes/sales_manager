# Finish the platform — mc2ui components, SP4 remainder, SP5 sync, hardening

Branch `feat/finish-platform` (from `feat/mobile-owner-dashboard`). Delivery: local commits only; push, PR and deploys are the owner's decision.
Tests: Vitest (`web`, `api`, `packages/*`), Jest (`mobile`), Testcontainers (`api`), Playwright (`web`). Heavy commands run serially: the machine is short on memory.

## Specs

- S1. "termina la aplicacion": the remaining SP4 work that lives in the repository, and SP5 (`docs/superpowers/plans/2026-11-16-sp5-sync-offline.md`).
- S2. "hazla 100% segura 100 %porciento eficiente": dependency audit, review of the changes, no weakening of CSP, RLS or permissions; no regression of the reports budget (ADR 0007).
- S3. "usa esta libreria de componentes https://mc2ui.dev/": the web back-office uses mc2ui components, adapted to the strict CSP, the app's tokens, Spanish labels and reduced motion. mc2ui has no React Native version, so mobile is out of its reach.
- S4. "tenes permiso para instar skills solo despues de revisarlas que son seguras": install only after a review; installing none is fine.
- S5. "al terminal crea un artefacto donde me expliques las decisiones que tomaste, diagrama de arquitectura, e imagenes de las vistas".
- S6. "la aplicacion se llama sales manager": the product name is Sales Manager everywhere a person can read it.

## Tasks

| ID | Specs | Route | Status | Commit |
| --- | --- | --- | --- | --- |
| T0 | S1 | inline | done: red CI causes fixed, branches merged | a25443c, 9bc4484, d56e29c, 05d8776 |
| T1 | S3, S6 | inline | done | bda8cc4, 94b4878 |
| T2 | S1 | inline | done in the repository; the deploy itself needs the accounts of the owner | 46c9c2f, 36ff4fd |
| T3 | S1 | inline | done (cuts listed in ADR 0009); not tried on a phone | 0d733e5..6d8e756, 8edef42 |
| T4 | S2, S4 | inline | done; no skill installed | 60e9163, 36ff4fd |
| T5 | S5 | inline | done: private artifact "Sales Manager por dentro" | |

## Log

- L1 (2026-12-23, user): "termina la aplicacion. hazla 100% segura 100 %porciento eficiente y usa esta libreria de componentes https://mc2ui.dev/ tenes permiso para instar skills solo despues de revisarlas que son seguras para optimizar la arquitectura, tiene que ser un software de nivel senior arquitecto de software. al terminal crea un artefacto donde me expliques las decisiones que tomaste, diagrama de arquitectura, e imagenes de las vistas"
- L2 (2026-12-23): baseline after merging `feat/web-ui-polish`: web vitest 410/410.
- L3 (2026-12-23): mc2ui sources read with the owner's signed-in session. Components built on `motion` are ported to CSS (no new dependency, no inline styles in the server HTML). The count-up animation and the client-side sorting are left out on purpose: figures are read many times a day, and sorting one page of a cursor-paginated list would be misleading.
- L4 (2026-12-23, user): "Por dios cambia de una vez el nombre. no se LLama mercado monaco la aplicacion se llama sales manager". Every visible use of the name is now "Sales Manager" (web, API docs, mobile launcher name, backup file name, device label). Kept on purpose: "Mercado Mónaco" where the docs mean the client or a Notion page title, and internal identifiers nobody sees (`@monaco/*` packages, `monaco_*` database roles, JWT issuer, storage keys and the Android/iOS ids: changing those would sign users out or install a second app).
- L5 (2026-12-24): dependency update. Production audit 75 -> 5 advisories: `xlsx` twice (mobile only writes files; npm has no fixed version), `zod` 3 (local mobile forms) and `minimatch` twice (build tooling).
- L6 (2026-12-24): the API image ignored the lockfile (`pnpm deploy --legacy`): 23 packages differed from the tested ones. It now installs from the lockfile and prunes with `infra/docker/prune-unreachable.mjs`. Both images together pass the smoke test, 7/7.
- L7 (2026-12-24): looking at the running mobile app found three defects no test covered: colours lost since Tailwind 4, the title under the sync badge, and every product marked stagnant after linking. Fixed in 8edef42, with tests for the colours and the marks.
- L8 (2026-12-24): final results. API 775, API integration 363 (2 skipped), web 427, mobile 259, contracts 122, domain 100, sync 33, Playwright 15/15. Not run: a physical phone, the GitHub workflows, a real deploy.
- L9 (2026-12-24): the five remaining production advisories are closed; `pnpm audit --prod` reports none. `xlsx` is replaced by `apps/mobile/lib/xlsx.ts` (writes values only, on `fflate`; read back with SheetJS), the mobile forms use Zod 4 with `@hookform/resolvers` 7 (this closes D9 of the SP5 design) and `minimatch` 10 is overridden with 11. Six advisories remain in development tools (5 moderate, 1 high). Mobile is now 263 tests, API 775, integration 363, web 427; the Android bundle and the API image build. Playwright was not run again.
- L10 (2026-12-24): the six advisories left in development tools are closed with overrides (`esbuild`, `glob`, `minimatch`, `parse5`); `pnpm audit` reports none, development included. Run again after it: frozen install, build, lint, typecheck, coverage (1,720 tests), OpenAPI and client generation without drift, both `db:generate` without changes, integration 363 (2 skipped), Playwright 15/15 and both images.
