---
name: dashboards-empresariales-nextjs
description: Diseña y construye dashboards empresariales útiles en Next.js (App Router + shadcn/ui + Tailwind + Recharts/TanStack Table) con buena UI/UX: KPIs, filtros, tablas, gráficos, estados y accesibilidad. Úsala siempre que se pida un dashboard, panel de administración, panel de métricas, reportes o analytics en Next.js/React, aunque no se diga "dashboard" explícitamente.
---

# Dashboards empresariales con Next.js

Objetivo: que el dashboard responda preguntas de negocio en menos de 5 segundos, no que "se vea bonito". Cada widget debe justificar su lugar.

## 0. Stack por defecto (salvo que el proyecto ya tenga otro)
- Next.js App Router (Server Components por defecto, `"use client"` solo en hojas interactivas)
- TypeScript estricto, Tailwind CSS, shadcn/ui (Card, Table, Tabs, Select, Popover, Calendar, Sheet, Skeleton, Badge, Tooltip, Command, Sidebar)
- Gráficos: Recharts vía `components/ui/chart` de shadcn (ChartContainer + ChartTooltip)
- Tablas: TanStack Table (paginación/orden/filtro del lado del servidor si >1k filas)
- Estado de filtros en la URL: `nuqs` (o `useSearchParams`) — nunca solo en useState
- Datos: fetch en Server Components o Server Actions; TanStack Query solo si hay polling/tiempo real
- Validación: Zod en los límites (params, respuestas de API, formularios)

## 1. Descubrimiento antes de dibujar (obligatorio)
Antes de escribir código, aclara o asume explícitamente:
1. **Quién lo usa** (director, gerente operativo, analista) — cambia densidad y profundidad.
2. **Qué decisiones toma** con él. Escribe 3–5 preguntas de negocio ("¿Vamos a cumplir la meta del mes?", "¿Qué cliente está en riesgo?").
3. **Cada KPI**: definición, fórmula, fuente, frecuencia de actualización, meta/umbral, dueño.
4. **Período y comparación** por defecto (mes actual vs mes anterior, YTD vs año anterior).
5. **Permisos**: qué ve cada rol (RBAC) — filtrar en el servidor, nunca ocultar solo en UI.
Si no hay respuesta, documenta las suposiciones en un comentario `// SUPUESTO:` y continúa.

## 2. Jerarquía de información (patrón F / pirámide invertida)
1. **Fila superior**: 3–5 KPI cards. Nunca más de 6.
2. **Centro**: 1–2 gráficos de tendencia que explican los KPIs.
3. **Abajo**: tablas de detalle / listas accionables ("top 10 en riesgo").
4. Drill-down: clic en KPI o punto del gráfico → vista filtrada (actualiza la URL).
Un dashboard por audiencia. Si mezclas ejecutivo + operativo, usa Tabs o rutas separadas.

## 3. KPI cards — anatomía
Cada card incluye: etiqueta clara, valor grande (`tabular-nums`), delta vs período anterior (flecha + % + color semántico), contexto ("vs mes anterior"), opcional sparkline o progreso hacia meta, tooltip con la definición del KPI.
- El color del delta depende del sentido del KPI (más costos = malo). Modela `goodDirection: "up" | "down"`.
- Nunca solo color: añade icono/signo para daltonismo.
- Valores abreviados (1,2 M) con el valor exacto en tooltip.

## 4. Elegir el gráfico correcto
| Pregunta | Gráfico |
|---|---|
| Evolución en el tiempo | Línea / área (máx. 4–5 series) |
| Comparar categorías | Barras horizontales ordenadas |
| Parte de un todo (≤5 partes) | Barra apilada 100% o donut (con total al centro) |
| Distribución | Histograma / box plot |
| Relación entre 2 métricas | Dispersión |
| Avance vs meta | Barra de progreso / bullet chart |
| Embudo | Barras decrecientes con % de conversión |

Reglas: eje Y desde 0 en barras; sin 3D; sin pie con >5 porciones; leyenda directa sobre la serie cuando se pueda; tooltip con fecha y valor formateado; una paleta categórica consistente en todo el producto (CSS vars `--chart-1..5`).

## 5. Tablas empresariales
- Columnas numéricas alineadas a la derecha con `tabular-nums`; texto a la izquierda.
- Encabezado fijo, orden por columna, búsqueda, filtros por faceta, paginación (o virtualización con @tanstack/react-virtual).
- Selección de columnas visibles, densidad (cómoda/compacta), exportar CSV.
- Acciones por fila en menú `...`; acciones masivas al seleccionar.
- Estados de fila con Badge semántico (no solo color de texto).
- Paginación/orden/filtro en el servidor reflejados en searchParams.

## 6. Filtros y estado global
- Barra de filtros arriba y fija: rango de fechas (con presets: Hoy, 7d, 30d, Mes, Trimestre, YTD), entidad (empresa/sucursal), segmento.
- Todo filtro vive en la URL → enlaces compartibles, back/forward funcionan.
- Mostrar filtros activos como chips removibles + "Limpiar todo".
- Indicar siempre "Datos actualizados: hace 5 min" y zona horaria.

## 7. Estados (no negociables)
Para cada widget implementa: **loading** (Skeleton con la misma forma, vía `<Suspense>` por widget para streaming), **vacío** (mensaje + acción sugerida), **error** (mensaje útil + reintentar, `error.tsx` por segmento), **sin permiso**, **datos parciales/desactualizados**. Un widget lento no debe bloquear el resto.

## 8. Formato de datos (i18n)
- Usa siempre `Intl.NumberFormat` / `Intl.DateTimeFormat` con el locale del usuario (p. ej. `pt-BR`, `es`), nunca concatenar strings.
- Moneda con código explícito (BRL, USD). Porcentajes con 1 decimal. Fechas relativas para lo reciente.
- Centraliza en `lib/format.ts` (formatCurrency, formatCompact, formatPercent, formatDate).

## 9. Visual y layout
- Layout: Sidebar colapsable (shadcn Sidebar) + header con breadcrumb, buscador (Command ⌘K), selector de organización y usuario.
- Grid de 12 columnas; cards con `gap-4`/`gap-6`; contenido máx. ~1600px.
- Densidad: escala de espaciado 4/8px; dashboards admiten más densidad que landing pages, pero texto ≥ 12px (cuerpo 14px).
- Neutros dominantes, un color de marca para acciones, colores semánticos solo para estados (éxito/alerta/error/info). Tokens CSS, nada de hex sueltos.
- Modo oscuro desde el inicio (next-themes), verificando contraste de gráficos en ambos.
- Responsive: en móvil, KPIs en carrusel o 2 columnas, tablas → lista de cards o scroll horizontal con primera columna fija.

## 10. Accesibilidad
Contraste 4.5:1, navegación completa por teclado, focus visible, `aria-label` en botones de icono, gráficos con resumen textual o tabla alternativa (`sr-only`), no transmitir significado solo con color, respetar `prefers-reduced-motion`.

## 11. Rendimiento
- Agregar en la base de datos/servidor, no en el cliente. Enviar al cliente solo lo que se pinta.
- Paralelizar fetches (`Promise.all`) y cachear con la estrategia de caché de Next adecuada (revalidate por tag/tiempo según frecuencia del KPI).
- `dynamic(() => import(...), { ssr: false })` para gráficos pesados si hace falta; evitar waterfalls en el cliente.
- Reservar alto de cada widget para CLS ≈ 0.

## 12. Estructura de carpetas sugerida
```
app/(dashboard)/layout.tsx          # sidebar + header
app/(dashboard)/overview/page.tsx   # compone widgets con <Suspense>
app/(dashboard)/overview/loading.tsx
app/(dashboard)/overview/error.tsx
components/dashboard/kpi-card.tsx
components/dashboard/trend-chart.tsx
components/dashboard/data-table/*
components/dashboard/filters-bar.tsx
lib/format.ts
lib/kpis.ts            # definiciones de KPIs
lib/queries/*.ts       # server-only
```

## 13. Skills complementarias (si están instaladas)
- `ui-ux-pro-max`: generar el design system con `--design-system --density 8 --page "dashboard"` y consultar `--stack nextjs` / `--stack shadcn`.
- `web-design-guidelines`: revisión final de los componentes.
- `vercel-react-best-practices`: rendimiento de React/Next.

## 14. Checklist antes de entregar
- [ ] Cada widget responde una pregunta de negocio escrita
- [ ] ≤ 6 KPIs arriba, cada uno con comparación y definición
- [ ] Filtros en URL, presets de fecha, chips activos
- [ ] Loading/vacío/error por widget
- [ ] Números formateados con Intl y tabular-nums
- [ ] Gráficos correctos para la pregunta, paleta consistente, accesibles
- [ ] Tablas con orden/búsqueda/paginación de servidor
- [ ] Permisos aplicados en servidor
- [ ] Dark mode y móvil revisados
- [ ] Revisión final de UI con web-design-guidelines (si está instalada)
