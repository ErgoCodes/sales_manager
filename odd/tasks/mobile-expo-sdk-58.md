# Mobile — Expo SDK 54 → 58

Upgrade apps/mobile so it opens in the current store Expo Go (SDK 58). Branch `chore/mobile-expo-sdk-58` (from main 79bc579). Delivery: single PR (owner merges). Tests: jest (`pnpm --filter mobile test`), lint, typecheck; manual run in Expo Go.

## Specs

- S1. "dice que la vercion del proyecto es incompatible con expo go que tengo que subir a la v58" / "has la migracion" — apps/mobile runs on Expo SDK 58 and loads in the store Expo Go on the owner's phone.
- S2. Existing behavior keeps working: mobile jest suite, lint and typecheck pass; the web app (React 19.3 nested under apps/web) and its tests are unaffected by the root React pin.
- S3. Dependencies are aligned with SDK 58 the way Expo recommends (`expo install --fix`), no unrelated upgrades.

## Tasks

| ID | Specs | Route | Status | Commit |
| --- | --- | --- | --- | --- |
| T1 | S1, S3 | inline | done | 0d36249, af5e630 |
| T2 | S2 | inline | done | (checks only) |
| T3 | S1 | inline (manual, owner's phone) | pending | |

## Log

- L1 (2026-11-23, user): "has la migracion" (after "dice que la vercion del proyecto es incompatible con expo go que tengo que subir a la v58").
- L2 (2026-11-23): research of SDK 55–58 breaking changes delegated (read-only), the inline budget does not cover four changelogs.
- L3 (2026-11-23): research done. Needed: root React pin 19.1.0→19.3.0, drop newArchEnabled/edgeToEdgeEnabled, @react-navigation imports → expo-router, jest-preset peer, async File.copy/write.
- L4 (2026-11-23): upgrade also surfaced TypeScript 6 `types` default, RN 0.88 strict types (onPress/refs/ColorValue), react-hooks refs lint in snackbar, async FileHandle.readBytes (restore always rejected), and unmapped Android eye icons. Approved `@parcel/watcher` build in pnpm-workspace.yaml.
- L5 (2026-11-23): verified — mobile jest 153/153 (14 suites, +4 new tests, RED observed first), mobile tsc clean, lint 0 errors; repo typecheck/lint clean; web vitest 405/405, api 725/725, domain 84/84; Metro serves exposdk:58.0.0 and the Android bundle builds (3378 modules). expo-doctor: only duplicate react 19.3.1 under web's Radix packages (pre-existing, not in the mobile bundle). T3 waits for the owner's phone.
- L6 (2026-11-23, user): "tuve como 19 errores puedes revisar ??" — all 19 were `TypeError: Cannot read property 'getAssetByID' of undefined` from expo-asset loading @expo/vector-icons fonts: uniwind 1.9's react-native shim did not forward RN 0.88's new public `AssetRegistry` (uniwind#737, fixed in 1.13.0). RED test reproduced it; upgraded to uniwind 1.13.2 (1.14.0 was 6 days old). Mobile jest 154/154, tsc and lint clean; rebuilt Android bundle contains the forwarding shim. Commit below.
