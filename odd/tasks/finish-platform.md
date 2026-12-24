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
| T1 | S3 | inline | in progress | |
| T2 | S1 | inline | pending: SP4 repo-side deploy (T11) and E2E/docs (T12) | |
| T3 | S1 | inline | pending: SP5 | |
| T4 | S2 | inline | pending: security and efficiency pass | |
| T5 | S5 | inline | pending: artifact | |

## Log

- L1 (2026-12-23, user): "termina la aplicacion. hazla 100% segura 100 %porciento eficiente y usa esta libreria de componentes https://mc2ui.dev/ tenes permiso para instar skills solo despues de revisarlas que son seguras para optimizar la arquitectura, tiene que ser un software de nivel senior arquitecto de software. al terminal crea un artefacto donde me expliques las decisiones que tomaste, diagrama de arquitectura, e imagenes de las vistas"
- L2 (2026-12-23): baseline after merging `feat/web-ui-polish`: web vitest 410/410.
- L3 (2026-12-23): mc2ui sources read with the owner's signed-in session. Components built on `motion` are ported to CSS (no new dependency, no inline styles in the server HTML). The count-up animation and the client-side sorting are left out on purpose: figures are read many times a day, and sorting one page of a cursor-paginated list would be misleading.
- L4 (2026-12-23, user): "Por dios cambia de una vez el nombre. no se LLama mercado monaco la aplicacion se llama sales manager". Every visible use of the name is now "Sales Manager" (web, API docs, mobile launcher name, backup file name, device label). Kept on purpose: "Mercado Mónaco" where the docs mean the client or a Notion page title, and internal identifiers nobody sees (`@monaco/*` packages, `monaco_*` database roles, JWT issuer, storage keys and the Android/iOS ids: changing those would sign users out or install a second app).
