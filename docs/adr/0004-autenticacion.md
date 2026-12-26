# ADR 0004 · Autenticación

- **Estado:** aceptada (2026-11-05)
- **Contexto:** SP2 · T3, `apps/api/src/modules/iam/` (`application/`, `infrastructure/`, `http/`), `src/common/http/client-ip.ts`, `src/infrastructure/rate-limit/` y las migraciones 0005 y 0006. Spec: [SP2](../superpowers/specs/2026-11-05-sp2-identidad-tenancy-design.md) (sección "Decisiones", que manda). La autorización está en el [ADR 0005](0005-autorizacion.md) y el aislamiento entre tenants, en el [ADR 0003](0003-aislamiento-tenants-rls.md).

## Contexto

Desde SP2 cada petición a la API tiene que llegar autenticada, aislada por tenant y autorizada. Hay tres restricciones que condicionan el diseño:

- **Antes del login (y del refresh) no hay tenant**, y RLS con `FORCE` no deja ver ninguna fila. Las únicas puertas son las funciones `SECURITY DEFINER` `auth_lookup_user` y `auth_lookup_refresh` (ADR 0003).
- **La web es un BFF**: el navegador nunca ve los tokens, y la API ve siempre la IP del servidor Next, no la del cliente.
- **Revocar tiene que tener efecto inmediato** (desactivar un usuario, revocar un dispositivo, cerrar sesión), sin esperar a que venza el access token.

## Decisión

### 1. Access token: JWT EdDSA de 10 minutos

- `jose`, algoritmo **EdDSA (Ed25519)**, `typ: at+jwt` (RFC 9068), 10 min. Claims: `sub` (usuario), `tid` (tenant), `did` (dispositivo), `sid` (familia de refresh), `iat`, `exp`, `iss`, `aud` y un `jti` aleatorio. **Sin permisos**: se resuelven por petición (punto 4).
- La verificación fija `algorithms: ['EdDSA']`, `typ`, `iss` y `aud`, admite 30 s de desfase de reloj y exige todos los claims, que además tienen que ser UUID. El `kid` se busca **solo** en el JWKS local (la clave actual y, opcionalmente, la anterior); los headers `jku`, `x5u` y `jwk` se ignoran (jose no los sigue y el resolver solo mira `kid`). Un test firma con ES256, con `kid` desconocido y con un `jwk` embebido, y los tres se rechazan.
- **Claves por entorno, validadas con Zod al arrancar** (`src/config/env.ts`): `JWT_PRIVATE_JWK` es un JWK privado Ed25519 en una línea de JSON (`kty: OKP`, `crv: Ed25519`, `x`, `d`, `kid`; objeto estricto, cualquier miembro extra como `jku` se rechaza). `JWT_PREVIOUS_PUBLIC_JWK` es opcional y tiene que ser **pública** (sin `d`) y con otro `kid`. Los errores nombran la variable pero nunca muestran su valor. `JWT_ISSUER` y `JWT_AUDIENCE` tienen valores por defecto.
- **No hay claves en el repo.** `pnpm --filter api keys:generate` imprime (no escribe a disco) una clave de desarrollo, su mitad pública y un `CLIENT_IP_HMAC_SECRET`, para pegarlos en `apps/api/.env`. Los tests generan claves efímeras en cada corrida (`generateSigningJwk`, `src/__tests__/test-config.ts`); el generador de OpenAPI también, y su salida no depende de la clave.
- **Rotación:** 1) pasar la mitad pública de la clave actual a `JWT_PREVIOUS_PUBLIC_JWK`; 2) poner la nueva en `JWT_PRIVATE_JWK` (con otro `kid`) y desplegar; 3) pasados 10 min más el margen de reloj, quitar la anterior. La clave privada vive solo en la API; la web nunca la tiene.

### 2. Refresh token opaco y rotativo, con detección de reuso

- 32 bytes aleatorios en base64url. En la DB solo se guarda su **SHA-256** (`refresh_tokens.token_hash`). Todos los tokens de un login comparten `family_id`, que es el `sid` del access token.
- `POST /auth/refresh`: `auth_lookup_refresh(hash)` da el tenant; el resto ocurre dentro de `withTenant`, con la fila del token bloqueada (`SELECT … FOR UPDATE OF r`), así que dos refrescos del mismo token se serializan:
  - **no rotado**: se marca `rotated_at` y se agrega el siguiente token de la familia, con `expires_at = min(ahora + 30 días, absolute_expires_at)`; la familia vence a los 90 días pase lo que pase.
  - **rotado hace ≤ 10 s (ventana de gracia)**: solo se emite un access token, **nunca** un refresh. No hace falta guardar el refresh nuevo en claro y un token robado no consigue el par vigente.
  - **rotado hace más de 10 s: reuso**. Se revoca toda la familia (`revoked_reason = 'reuse_detected'`) y se escribe `refresh_reuse_detected` en `audit_events`.
  - revocado, vencido, con el dispositivo revocado o con el usuario desactivado: 401, sin tocar nada.
- **El commit ocurre antes del 401.** La unidad de trabajo revierte si la función lanza, así que los casos de uso que tienen que persistir algo *y* fallar (reuso, login fallido con auditoría, contraseña actual incorrecta) devuelven un resultado (`{ kind: 'reuse' }`) y lanzan el error **después** de que `run` hizo commit.

### 3. Dispositivos y sesiones

- Un login reusa el `deviceId` que envía el cliente **solo si es del mismo usuario y no está revocado**; si no, crea un dispositivo nuevo. Reusarlo revoca las familias anteriores de ese dispositivo (`superseded`): una sesión viva por dispositivo.
- `POST /auth/logout` revoca la familia actual (`logout`). `POST /auth/password` exige la contraseña actual, revoca los **demás** dispositivos del usuario y sus familias, revoca la familia actual y abre una nueva en el mismo dispositivo: la respuesta trae el par nuevo. Una contraseña actual incorrecta da `400 INVALID_CURRENT_PASSWORD` (no 401, para que el BFF no lo confunda con una sesión vencida).

### 4. `AuthGuard` global y verificación por petición en una sola consulta

- `AuthGuard` es `APP_GUARD`: **toda ruta exige `Authorization: Bearer`** salvo las marcadas con `@Public()` (hoy `GET /health`, `POST /auth/login` y `POST /auth/refresh`). `/docs` es una ruta de Express montada por Swagger, fuera de los controllers, y sigue igual (solo fuera de producción).
- Tras verificar el JWT, el caso de uso `Authenticate` abre `withTenant(tid)` y ejecuta **una** consulta (`ActorStateRepository`): `users` ⋈ `devices` (el dispositivo tiene que ser de ese usuario) con `status`, `must_change_password`, `devices.revoked_at IS NULL`, un `EXISTS` sobre `refresh_tokens` que comprueba que la familia `sid` de ese dispositivo tiene algún token sin revocar (índice `(tenant_id, family_id)`), y las asignaciones con los permisos de cada rol y sus puntos **no archivados** agregados con `json_agg`. Con eso arma el `AuthenticatedActor` (`userId`, `tenantId`, `deviceId`, `sessionId`, `assignments`, permisos efectivos). Desactivar, revocar o cerrar sesión corta el acceso en la petición siguiente; está probado de punta a punta.
- Si `must_change_password` está activo, todo responde `403 PASSWORD_CHANGE_REQUIRED` salvo las rutas con `@AllowPendingPasswordChange()`: `POST /auth/password`, `POST /auth/logout` y `GET /me`.
- **Tenant de solo lectura (demo pública, SP4 · D10).** La misma consulta hace además `JOIN tenants` y lee `tenants.read_only` (sin un viaje extra a la base); el actor lleva `tenantReadOnly`. Con `true`, el guard responde `403 DEMO_READ_ONLY` a toda ruta que no sea `GET`/`HEAD` salvo las marcadas con `@AllowOnReadOnlyTenant()`, que hoy es solo `POST /auth/logout` (`POST /auth/login` y `POST /auth/refresh` son `@Public()` y el guard no las mira). Es **denegación por defecto**: una ruta nueva que muta queda bloqueada sin que nadie se acuerde, y `read-only-tenant.e2e.test.ts` recorre todas las rutas registradas en el router de Express para comprobarlo (falla también si aparece una mutación `@Public()` fuera de la lista). El chequeo va antes del de contraseña pendiente y nunca reemplaza al de permisos.
- En un tenant de solo lectura **no se exige ni se permite cambiar la contraseña**: `Authenticate`, el login y `GET /me` informan `mustChangePassword: false` aunque la fila diga `true`, `POST /auth/password` responde `403 DEMO_READ_ONLY`, y una contraseña temporal vencida no bloquea el login (ahí no hay cambio posible, así que tampoco vencimiento). `tenantReadOnly` es opcional en el tipo `AuthenticatedActor` solo para que los scripts de confianza (seeds) armen un actor sin él; `Authenticate`, la única fuente del guard, lo pone siempre desde la base.
- `@RequirePermission(p)` es el chequeo grueso del ADR 0005 (el permiso en algún alcance); la autoridad sigue siendo el caso de uso.
- `AllExceptionsFilter` respeta un `code` explícito de un 4xx (`{ code, message }`, con forma `^[A-Z][A-Z_]+$`), para que el BFF distinga `PASSWORD_CHANGE_REQUIRED` de un 403 de permisos.

### 5. Los repositorios IAM solo existen dentro de `TenantUnitOfWork`

- Puerto `TenantUnitOfWork.run(tenantId, scope => …)` (`domain/auth-ports.ts`); su adaptador, `DrizzleTenantUnitOfWork`, envuelve `withTenant` y es **el único** que construye los repositorios (`users`, `tenants`, `devices`, `refreshTokens`, `audit`, `actors`).
- **Por tipos:** los repositorios reciben `TenantTransaction`, una `Transaction` con una marca (`unique symbol` no exportado) que solo `withTenant` produce. Pasarles la base raíz o una transacción sin tenant no compila (hay un `@ts-expect-error` que lo vigila en `pnpm typecheck`).
- **Por lint:** `no-restricted-imports` prohíbe importar `**/repositories/**` desde cualquier archivo de `src/` o `test/` salvo `*unit-of-work.ts` y los propios repositorios; `architecture.test.ts` comprueba la regla. Los casos de uso tampoco pueden importar `infrastructure/` (ADR 0001).
- Las inserciones pasan el `tenant_id` explícito, y RLS (`WITH CHECK`) lo valida igual.

### 6. Login sin enumeración

`auth_lookup_user(email)` → si no existe, se verifica la contraseña contra un **hash dummy con los mismos parámetros** (calculado una vez por proceso) y el intento va al log estructurado (`login_unknown_email`, con IP y sin email), porque `audit_events` siempre pertenece a un tenant. Si existe, se verifica el hash y **después** se evalúan `disabled` y el vencimiento de la contraseña temporal (72 h). Todos los fallos dan el mismo `401 Invalid email or password`; los de un usuario real se auditan (`login_failed` con `reason`). Un test de integración compara la mediana de tiempos de email inexistente y contraseña incorrecta (tolerancia 0,33×–3×).

Contraseñas: argon2id con `@node-rs/argon2` y los parámetros de OWASP (m = 19 MiB, t = 2, p = 1). Un hash almacenado corrupto cuenta como contraseña incorrecta, no como 500.

### 7. IP del cliente: header firmado del BFF o `TRUSTED_PROXY_HOPS`

Header único, firmado con `CLIENT_IP_HMAC_SECRET` (≥ 32 caracteres, compartido con la web, obligatorio en producción):

```
x-monaco-client-ip: v1;<ip>;<unix segundos>;<base64url(HMAC-SHA256(secret, "v1\n<ip>\n<ts>\n<MÉTODO>\n<path sin query>"))>
```

- El middleware (`src/common/http/client-ip.ts`) corre antes de los guards. Acepta el header solo si la versión es `v1`, la IP es válida (`net.isIP`), el timestamp está a **±30 s** del reloj de la API y el MAC coincide (comparación en tiempo constante). El MAC cubre **método y path**: un header capturado no sirve en otro endpoint ni pasado medio minuto.
- Si no hay header firmado válido (mobile habla directo con la API) y `TRUSTED_PROXY_HOPS` > 0 (enmienda de SP4 · D12), la IP es la entrada de `X-Forwarded-For` que está **`TRUSTED_PROXY_HOPS` posiciones desde la derecha**: la que agregó el proxy de confianza más externo (1 = el proxy del proveedor delante de la API). Las entradas de la izquierda las escribe el cliente y nunca se usan. Si la lista es más corta que el número de saltos o la entrada en esa posición no es una IP (`net.isIP`, sin puerto), los proxies no son los configurados: se usa el socket, nunca una entrada más a la izquierda. Es el mismo algoritmo que el BFF (`clientIpFromHeaders`), sin `x-real-ip`. El valor va de 0 a 10.
- Con `TRUSTED_PROXY_HOPS=0` (el default) o en cualquier otro caso se usa la dirección del socket (normalizando `::ffff:a.b.c.d`), y **`X-Forwarded-For` no se lee**, exactamente como antes de SP4 (comparado contra la versión de `main` en T7). Express no tiene `trust proxy` en ningún caso: el cálculo es solo del middleware.
- Configurar más saltos de los reales deja la IP en manos del cliente (podría elegir su propia clave de rate limiting); configurar menos hace que todos compartan la IP de un proxy. Detrás del proxy del proveedor de la demo va `1`.
- Riesgo aceptado: dentro de esos 30 s, quien pueda ver el tráfico BFF → API podría repetir el header en el mismo endpoint; ese tramo va por TLS o red privada y ya transporta el bearer, que vale más.

### 8. Rate limiting con store en Postgres

- `@nestjs/throttler` con un `ThrottlerStorage` propio (`PostgresThrottlerStorage`), compartido entre instancias. Dos throttlers con nombre, activos solo en las rutas que usan `@UseGuards(ThrottlerGuard)`:
  - `ip`: 30 peticiones/min por IP de cliente.
  - `credential`: 5 intentos cada 5 min por **(IP, email)** en el login, o por **(IP, usuario)** en `POST /auth/password`. `POST /auth/refresh` solo usa el de IP.
  - **Nunca por email solo**: nadie puede dejar afuera al owner a propósito. Bloquear en una IP no afecta a otras.
- **Backoff progresivo:** al pasar el límite la clave se bloquea `blockDuration` (1 min) y cada bloqueo consecutivo dura el doble, con tope de 15 min; los *strikes* se olvidan 24 h después del último bloqueo. Mientras dura el bloqueo los intentos no suman. La respuesta es 429 con `Retry-After-<throttler>`.
- **Dónde vive el store:** tabla `rate_limits` (sin tenant: el login no tiene tenant). Tiene RLS **forzado y ninguna política**, así que todo rol sin `BYPASSRLS` no ve ni escribe nada, y `monaco_app` **no tiene ningún privilegio** sobre ella. La única puerta es `rate_limit_hit(key, ttl_ms, limit, block_ms, max_block_ms)`: `SECURITY DEFINER`, dueño `monaco_auth` (que ya es `NOLOGIN BYPASSRLS` y recibe DML solo sobre esta tabla), `search_path` fijo, `EXECUTE` solo para `monaco_app` y validación de argumentos. Cuenta el intento de forma atómica (`INSERT … ON CONFLICT DO NOTHING` + `SELECT … FOR UPDATE`) y limpia de forma oportunista las claves que ya no tienen nada que recordar. Las claves son SHA-256 que arma el guard: ni IP ni email quedan en claro. El guard de esquema la lista como la excepción "sin tenant" y `auth-db.test.ts` prueba privilegios, dueño, ventana, bloqueo, duplicación y tope.

### 9. Ajustes de la revisión de T1 (migraciones 0005 y 0006)

- `monaco_app` pierde el `UPDATE` sobre toda la tabla `tenants` y conserva solo `UPDATE (name)`: es lo mínimo que Postgres exige para `SELECT … FOR UPDATE` (el mutex del invariante de owner de T4) y la única columna que `tenant:manage` puede llegar a cambiar. Un test verifica que el lock funciona y que cambiar `slug` falla.
- El `CHECK` de `role_permissions.permission` pasa de una regex a `permission IN (…)` **generado desde `PERMISSIONS`** en el esquema Drizzle. Dos tests impiden que diverjan: uno unitario compara el último snapshot de drizzle-kit con el catálogo (falla si alguien cambia el catálogo y no corre `db:generate`) y uno de integración compara la restricción real de la base.

### 10. Sesión web (BFF) y CSP (T6)

Código en `apps/web/src/lib/session`, `lib/security`, `lib/api/bff-fetch.ts`, `src/proxy.ts` y las páginas `/login`, `/cambiar-contrasena` y `/logout`.

- **Cookies** `httpOnly`, `Secure`, `Path=/`, sin `Domain`: `__Host-access` (`SameSite=Lax`, vence 30 s antes que el JWT para que el `proxy` refresque antes de un 401), `__Host-refresh` (`Strict`, 30 días), `__Host-device_id` (400 días) y `__Host-must_change_password` (solo una pista de UX para el redirect; la API sigue siendo la autoridad). Borrar una cookie `__Host-` es un `Set-Cookie` vacío con `Max-Age=0` y los mismos atributos: `cookies().delete()` no sirve porque omite `Secure`.
- **El refresh solo ocurre donde se pueden escribir cookies**: `proxy.ts` (cuando falta la cookie de acceso pero existe la de refresh; la cookie nueva también se inyecta en la petición en curso para que los Server Components la vean), Server Actions y Route Handlers (cliente autenticado con `canRefresh: true`: un 401 refresca una vez y reintenta una vez). Los Server Components solo leen y nunca refrescan.
- **Single-flight** por sesión (clave: SHA-256 del refresh token) dentro del proceso Node: dos refrescos simultáneos comparten una sola llamada. Entre procesos mandan el `FOR UPDATE` y la ventana de gracia de 10 s de la API (esa respuesta no trae refresh token: la web conserva la cookie que ya tiene). Un 4xx del refresh cierra la sesión (cookies borradas); un 5xx, un 429 o un error de red no: el `proxy` responde 503 y conserva las cookies.
- **Login**: borra las cookies de sesión previas antes de emitir las nuevas (anti-fijación) y envía `deviceId` solo si la cookie es un UUID. Los errores son genéricos y en español. **Logout** (`POST /logout`): si solo queda la cookie de refresh (la de acceso vence antes), refresca primero para poder revocar la familia en la API, llama a `/auth/logout` y, pase lo que pase, borra las cookies.
- **IP firmada**: `lib/security/client-ip.ts` repite el algoritmo de `signClientIp` de la API (hay un test con vectores de la implementación de la API). La IP sale de `x-forwarded-for` contando `TRUSTED_PROXY_HOPS` posiciones **desde la derecha** (las entradas de la izquierda las controla el cliente, así que nunca se confía en el primer salto por su posición); `x-real-ip` solo se usa con saltos de confianza y sin `x-forwarded-for`. El valor por defecto es 0: no se confía en ningún header reenviado, el header firmado se omite y la API usa la IP del socket (la del propio BFF), lo que es seguro pero hace que los límites de tasa se midan por la IP del BFF hasta que se configure el número de proxies. Sin IP válida o sin secreto, el header también se omite.
- **CSRF**: `serverActions.allowedOrigins` sale de `APP_ORIGINS`. Todo Route Handler que modifica algo usa `isAllowedOrigin`: rechaza `Sec-Fetch-Site` cross-site/same-site y un `Origin` fuera de la lista, y exige uno de los dos. Los GET nunca cambian estado (`/logout` responde 405 a un GET).
- **CSP con nonce** generada en `proxy.ts` para cada petición (`script-src 'self' 'nonce-…' 'strict-dynamic'`, sin `unsafe-inline`; `unsafe-eval` solo en desarrollo). Un nonce exige renderizar cada página por petición y es incompatible con el shell estático de PPR, así que se **desactivaron `cacheComponents` y `partialPrefetching`** y el layout raíz llama a `connection()`. Verificado con `next build && next start`: el HTML trae el nonce en los scripts y todas las rutas son dinámicas.
- **PWA**: la web se instala con `app/manifest.ts` y `public/sw.js`. El service worker solo guarda la página sin conexión y sus archivos: nunca páginas ni datos, para que no quede información privada después de cerrar sesión. `worker-src 'self'` es explícito porque `'strict-dynamic'` anula `'self'` en `script-src`. Los archivos que el navegador pide antes del login están en `PUBLIC_FILES` de `proxy.ts`; un archivo nuevo en `public/` queda detrás de la sesión hasta que se agregue ahí.
- **Entorno**: `CLIENT_IP_HMAC_SECRET` (el mismo de la API) y `APP_ORIGINS` son obligatorios en producción y nunca llevan `NEXT_PUBLIC_`.

### 11. Sesión en mobile (SP4 · T10a)

Código en `apps/mobile/lib/session` (`session.ts`, `secure-storage.ts`, `routes.ts`, `react.ts`), el cliente generado en `apps/mobile/lib/api/schema.d.ts` (`pnpm --filter mobile api:generate`, vigilado por el job `openapi-drift`) y las pantallas `app/account/` (entrada: Configuración → "Cuenta en línea"). Mobile es un cliente público nativo sin BFF: habla directo con la API y no importa `@monaco/contracts` en runtime (sigue con Zod 3; spec de SP4, D8).

- **Almacenamiento:** el refresh token y el `deviceId` van a `expo-secure-store` (Keychain/Keystore) con `keychainAccessible: WHEN_UNLOCKED_THIS_DEVICE_ONLY`: solo se leen con el dispositivo desbloqueado y no migran a otro equipo desde un backup. En Android, el plugin de `expo-secure-store` (`configureAndroidBackup: true` en `app.json`) excluye sus datos de Auto Backup. **El access token vive solo en memoria**; nunca se persiste nada más del servidor.
- **Login:** `POST /auth/login` con el `deviceId` guardado (si hay) y `device: { label: 'Android · Monaco' | 'iOS · Monaco', platform }`; se guarda el `deviceId` que devuelve la API (puede ser uno nuevo si el anterior fue revocado). Si la respuesta trae `mustChangePassword`, la sesión queda bloqueada desde ese momento, antes de que responda `GET /me`.
- **Cliente:** `openapi-fetch` con un `fetch` propio que agrega el bearer y, ante un 401, refresca y reintenta **una** vez (la petición se clona antes de enviarla para poder repetir el cuerpo). Si el token nuevo también recibe 401 (dispositivo revocado, usuario desactivado), la sesión se borra.
- **Refresh:** antes de usar un access al que le quedan 30 s o menos, o ante un 401. **Single-flight** por proceso: una sola promesa compartida, así dos peticiones que fallan a la vez no presentan dos veces el mismo token (fuera de la ventana de gracia eso sería reuso y revocaría la familia). Una respuesta sin `refreshToken` (ventana de gracia) conserva el guardado. Un 4xx del refresh distinto de 429 (reuso, revocación, vencido) borra la sesión y vuelve al login con un mensaje genérico; un 429, un 5xx, un error de red o un refresh que no responde en 10 s (se aborta para no bloquear las peticiones que esperan el single-flight) la conservan, como en la web. Conservarla falla cerrado: la API hace commit de la rotación antes de emitir el access, así que si la respuesta se perdió el token viejo solo vale 10 s más (ventana de gracia) y después cuenta como reuso y revoca la familia.
- **Contador de generación y almacenamiento en serie:** cada login, cambio de contraseña o borrado incrementa un contador; un refresh o un `GET /me` que estaban en vuelo cuando la sesión cambió descartan su resultado, así un logout no "resucita" la sesión. Las operaciones sobre el almacenamiento seguro se ejecutan en orden de llamada, así que la escritura lenta de un token rotado nunca queda después del borrado de un logout posterior.
- **Cambio de contraseña obligatorio:** mientras está pendiente, el cliente rechaza sin tocar la red toda petición que no sea `POST /auth/password`, `POST /auth/logout` o `GET /me` (las mismas de `@AllowPendingPasswordChange()`), y las pantallas solo llevan a la de cambio. Un `403 PASSWORD_CHANGE_REQUIRED` de la API también activa ese estado. El cambio guarda el par nuevo que devuelve la API (rota la familia del dispositivo).
- **Logout:** `POST /auth/logout` con un tope de 3 s y, pase lo que pase (sin red, 5xx, API colgada), se borran el refresh token guardado y el estado en memoria. El `deviceId` se conserva, como la cookie `__Host-device_id` de la web: no es secreto y la API solo lo reusa para el mismo usuario y si no está revocado.
- **Ciclo de vida:** al arrancar, si hay un refresh guardado, se refresca y se lee `GET /me`; sin red queda "Sin conexión" con la sesión guardada intacta. Cada vez que la app vuelve a primer plano se revalida con `GET /me`, así una revocación desde `/dispositivos` de la web devuelve al login.
- **Configuración:** `EXPO_PUBLIC_API_URL` por perfil de `eas.json` (no es secreto: Expo lo inserta en el bundle; tiene que leerse literal como `process.env.EXPO_PUBLIC_API_URL`). El perfil `development` apunta a `http://10.0.2.2:4000` (la API local vista desde el emulador de Android; en un teléfono físico va la IP de la máquina en `.env.local` al correr `expo start`). `preview` y `production` quedan vacíos hasta que exista la URL pública (SP4 · T11); vacío, la sección muestra "Servidor no configurado".
- **Expo web:** no hay `expo-secure-store`, así que no hay sesión en línea; la sección muestra "Disponible en Android e iOS".
- **IP del cliente:** mobile no firma la IP (no tiene secreto, y no debe tenerlo). La API ve la del socket; detrás de un proxy, la enmienda `TRUSTED_PROXY_HOPS` de SP4 (D12) se ocupa de que el rate limiting no mida a todos los móviles por la IP del proxy.

## Alternativas descartadas

- **Permisos o roles dentro del JWT:** ahorra la consulta por petición, pero revocar un rol tardaría hasta 10 min o exigiría versionar tokens. La consulta es una sola y usa índices; si las mediciones lo piden, se agrega una caché por `(usuario, authz_version)`.
- **Solo verificar el JWT, sin chequeo en la DB:** desactivar o cerrar sesión no cortaría el acceso hasta que venza el token.
- **HS256 con secreto compartido:** obligaría a dar el secreto a quien quiera verificar tokens; EdDSA permite publicar la clave pública más adelante.
- **Guardar el refresh nuevo en claro para devolverlo en la ventana de gracia:** un token robado obtendría el par vigente. Emitir solo un access token cierra esa puerta sin guardar secretos.
- **Store del throttler en memoria o en Redis:** en memoria no se comparte entre instancias; Redis sería otra pieza de infraestructura solo para esto. Postgres ya está y el volumen (login, refresh, contraseña) es bajo.
- **Tabla `rate_limits` con una política `TO monaco_app USING (true)`:** más simple, pero ante una inyección SQL la app podría leer o borrar todos los contadores. Con la función, `monaco_app` solo puede sumar un intento a una clave.
- **`X-Forwarded-For` con `trust proxy`:** cualquier cliente puede inventarlo si algo del camino no lo reescribe. Un header firmado no depende de la topología.
- **Tabla `sessions` aparte:** la familia de `refresh_tokens` ya es la sesión, y el esquema de T1 no la tiene; el `EXISTS` sobre la familia alcanza.

## Consecuencias

- Cada petición autenticada abre dos transacciones cortas: la del guard (una consulta) y la del caso de uso.
- La API no arranca sin `JWT_PRIVATE_JWK`: en local hay que correr `keys:generate` una vez (README, `.env.example`).
- El BFF (T6) tiene que firmar la IP con el mismo esquema (`signClientIp` sirve de referencia) y tratar `PASSWORD_CHANGE_REQUIRED`, el 401 de refresh y `INVALID_CURRENT_PASSWORD` por separado.
- `POST /users` (T4) debe sumar `@UseGuards(ThrottlerGuard)`; otros endpoints públicos nuevos tienen que marcarse con `@Public()` a propósito.
- El cambio de contraseña calcula argon2 dentro de la transacción (~decenas de ms con la conexión tomada); es aceptable por su baja frecuencia y su rate limit.
- Riesgos aceptados: el replay de la IP firmada dentro de 30 s (punto 7) y que, al ser el email único global, la enumeración entre tenants sigue siendo posible a muy baja velocidad (spec de SP2).

## Enmienda: lease de permisos y límite por dispositivo (2026-12-23)

El sync de mobile ([ADR 0009](0009-protocolo-sync-mobile.md)) agrega dos piezas:

- **Lease de permisos.** `GET /sync/pull` entrega un JWT EdDSA firmado con la misma clave, con `typ: perm-lease+jwt` y `aud: monaco-mobile-lease`. Prueba qué permisos tenía el usuario en un punto cuando estuvo en línea por última vez. **No es una credencial:** el `AuthGuard` exige el `typ` y el `aud` del access token, así que un lease enviado como bearer recibe 401 (hay un test). Solo lo lee el push, y solo para ventas.
- **Límite por dispositivo.** `/sync/*` cuenta 60 peticiones por minuto por dispositivo, además de los límites existentes, para que varias cajas detrás de una misma IP no se bloqueen entre sí.
