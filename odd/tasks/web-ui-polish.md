# Web UI polish — Recharts charts and a polished back-office

Branch `feat/web-ui-polish`. Delivery: single PR (owner merges). Tests: Vitest (`pnpm --filter web test`), Playwright e2e in CI.

## Specs

- S1. "refactoriza la ui usa react charts para los graficos" — the dashboard charts (daily series, top products, by location) use Recharts (owner chose Recharts over TanStack react-charts, 2026-11-22). Pinned to 3.10.1 (3.11.0 was 5 days old).
- S2. The strict CSP (`style-src 'self' 'nonce-…'`) stays unchanged: charts render only on the client (Recharts sets styles through the CSSOM, which the CSP allows); the server HTML carries a placeholder with no `style` attribute. Every chart keeps its "Ver como tabla" equivalent and an accessible label.
- S3. "y pule el resto" — polish the shared shell and primitives every page uses: sidebar with icons and active state, a mobile navigation, header, buttons (press feedback, no `transition: all`), cards, KPI tiles, segmented filters, loading skeletons, login and home pages. Spanish UI labels stay as they are (e2e and unit tests select by them).
- S5. "el login deberia tener en el campo de contrasenna el togle para ver los caracteres" / "mas bien el eye" — an eye button inside the password field shows/hides the characters.
- S6. "porque si en la seccion de productos mas bendidos cambio el filtro de ventas a cantidad y asi se refresca toda la pagina?" — switching the ranking order reloads only the top-products card and keeps the scroll position.
- S4. Charts do not animate (functional data seen many times a day); motion elsewhere respects `prefers-reduced-motion`.

## Tasks

| ID | Specs | Route | Status | Commit |
| --- | --- | --- | --- | --- |
| T1 | S1, S2, S4 | inline | done | 6a9977c |
| T2 | S3, S4 | inline | done | 3a3f2d9 |
| T3 | S5 | inline | done | a1274c6 |
| T4 | S6 | inline | done | 858eeb5 |

## Log

- L1 (2026-11-22, user): "primero refactoriza la ui usa react charts para los graficos y pule el resto"
- L2 (2026-11-22): owner picked "Recharts (Recommended)".
- L3 (2026-11-22): verified — web vitest 407/407, lint, typecheck, `next build`; production server (`next start`) renders /tablero with Recharts and no console/CSP errors; checked at 1280px and 390px. E2E not run locally (CI runs it on the PR).
- L4 (2026-11-22, user): "el login deberia tener en el campo de contrasenna el togle para ver los caracteres", then "mas bien el eye".
- L5 (2026-11-22): T3 verified — web vitest 408/408, lint, typecheck; dev server renders the toggle.
- L6 (2026-11-22, user): "porque si en la seccion de productos mas bendidos cambio el filtro de ventas a cantidad y asi se refresca toda la pagina?"; then copied the avangport skill `dashboards-empresariales-nextjs`; "ok mezclalo".
- L7 (2026-11-22): T4 verified — vitest 410/410, lint, typecheck; in the browser, clicking "Cantidad" kept scrollY (642→642), showed no other card loading, and redrew the ranking by quantity.
