# ADR 0010 · Migración de los ids de mobile a UUIDv7 por SQL con copia previa

- **Estado:** aceptada e implementada (2026-12-23). Falta probarla en un teléfono real con una copia de datos de producción.
- **Contexto:** SP5, `apps/mobile` (`db/`, `drizzle/`, `lib/backup.ts`). Spec: [SP5](../superpowers/specs/2026-11-16-sp5-sync-offline-design.md). Relacionado con el [ADR 0003](0003-aislamiento-tenants-rls.md) (UUIDv7 en el servidor) y el [ADR 0009](0009-protocolo-sync-mobile.md) (protocolo de sync).

## Contexto

Las tablas de mobile usan ids enteros autoincrementales (`apps/mobile/db/schema.ts`). El servidor usa UUIDv7 y la idempotencia del sync se basa en ids generados por el dispositivo (ADR 0006 §4), así que los ids locales tienen que ser UUIDv7. La app ya está instalada con datos reales de un negocio; la migración tiene que conservar cada venta, movimiento y gasto, reescribir las FKs (`ventas.producto_id`, `ventas.sesion_id`, `movimientos_almacen.producto_id`), seguir abriendo respaldos viejos y dejar la suite financiera en verde (docs/20). Las apps no se pueden desactualizar desde las tiendas, así que no hay rollback de código, solo de datos.

## Decisión

1. **Una migración SQL pura** (`0004_uuid_ids.sql`) aplicada por `useMigrations` al arrancar y por `db/__tests__/test-db.ts` en los tests: reconstruye cada tabla con `id text` UUIDv7, conserva `legacy_id`, reescribe las FKs por *join*, recrea los índices y agrega `ventas.ticket_id` y `occurred_at`. Los UUIDv7 se generan en SQL (`printf` + `randomblob`), con el timestamp tomado de la fecha de negocio de la fila.
2. **Verificación dentro de la transacción:** conteos por tabla y sumas de importes contra una tabla con `CHECK (ok = 1)`; cualquier diferencia aborta y deja el esquema viejo. Una venta o un movimiento cuyo producto ya no existe se conserva con un producto archivado "Producto eliminado #N", en vez de bloquear la migración.
3. **Copia previa automática** a `db.pre-uuid.sqlite` con `VACUUM INTO` (instantánea consistente, incluye el WAL) antes de migrar, conservada 30 días y exportable desde Configuración (`lib/pre-uuid-backup.ts`). Sin copia, no se migra.
4. **Respaldos:** un respaldo con el esquema viejo se restaura como hoy y se migra en el siguiente arranque, porque el journal de Drizzle viaja en el archivo. Un respaldo nuevo no se abre en una versión vieja de la app.
5. **Ids nuevos en la app:** generador UUIDv7 de `@monaco/contracts/ids` (sin Zod), con `crypto.getRandomValues` de `expo-crypto` como polyfill (`lib/crypto-polyfill.ts`), porque Hermes no trae Web Crypto.

**Verificado en el código (Expo SDK 58):** expo-sqlite 58 trae SQLite 3.53.3; el migrador de Drizzle envuelve todas las migraciones pendientes en un solo `BEGIN`/`COMMIT`; la migración funciona con `foreign_keys` encendido o apagado (test). En una computadora, 50.000 ventas y 10.000 movimientos (5,4 MB) se copian en 26 ms y se migran en 0,6 s; el archivo queda en 20,6 MB. **Pendiente:** medir lo mismo en un teléfono de gama baja.

## Alternativas descartadas

- **Migración en JavaScript** (leer filas, generar ids con el generador de la app, reescribir): ids generados con la misma función que el resto, pero fuera del migrador de Drizzle, con estado intermedio que hay que reanudar si la app muere, y los tests no la aplicarían solos.
- **Columna `uuid` paralela conservando el id entero como PK:** evita reconstruir tablas, pero deja dos identidades para siempre y cada consulta y cada FK tendría que elegir cuál usar.
- **No migrar y mapear ids en el op-log:** el sync tendría que traducir ids en cada operación y en cada pull; un mapeo perdido corrompe la historia.
- **Migrar solo las tablas que se sincronizan:** `productos`, `ventas` y `movimientos_almacen` se sincronizan, pero `sesiones_venta` y `gastos` comparten respaldos y reportes; dos esquemas de ids en la misma base complican todo para ahorrar poco.

## Consecuencias

- Todas las firmas de `db/*.ts`, `CartItem.productId` y las pantallas pasan de `number` a `string`; la lógica financiera no cambia.
- La migración es irreversible en código; la vuelta atrás es restaurar `db.pre-uuid.sqlite` (30 días) o un respaldo.
- El primer arranque tras actualizar tarda más (se muestra "Preparando la base de datos…").
- Las filas viejas conservan `legacy_id`, útil para soporte y para comparar con respaldos anteriores.
