-- Integer ids become UUIDv7 (ADR 0010). Hand-written: Drizzle's own rebuild cannot map ids.
-- Runs inside the migrator's transaction; any failure leaves the old schema untouched.
-- UUIDv7 = 48 bits of milliseconds + version 7 + 12 random bits + variant + 62 random bits.
-- A sale or movement whose product is gone keeps its row, under an archived placeholder.
INSERT INTO `productos` (`id`, `nombre`, `unidad_medida`, `activo`)
SELECT `producto_id`, 'Producto eliminado #' || `producto_id`, 'ud', false
FROM (SELECT `producto_id` FROM `ventas` UNION SELECT `producto_id` FROM `movimientos_almacen`)
WHERE `producto_id` NOT IN (SELECT `id` FROM `productos`);
--> statement-breakpoint
CREATE TABLE `__new_productos` (
	`id` text PRIMARY KEY NOT NULL,
	`legacy_id` integer,
	`nombre` text NOT NULL,
	`unidad_medida` text NOT NULL,
	`categoria` text,
	`precio_costo` real,
	`precio_efectivo` real,
	`precio_transferencia` real,
	`costo_promedio` real DEFAULT 0 NOT NULL,
	`umbral_alerta` integer,
	`fecha_vencimiento` text,
	`activo` integer DEFAULT true NOT NULL
);
--> statement-breakpoint
INSERT INTO `__new_productos`
SELECT lower(printf('%08x-%04x-7%s-%s%s-%s', (1767225600000 + p.`id`) >> 16, (1767225600000 + p.`id`) & 65535,
    substr(hex(randomblob(2)), 1, 3), substr('89ab', 1 + (random() & 3), 1),
    substr(hex(randomblob(2)), 1, 3), hex(randomblob(6)))),
  p.`id`, p.`nombre`, p.`unidad_medida`, p.`categoria`, p.`precio_costo`, p.`precio_efectivo`,
  p.`precio_transferencia`, p.`costo_promedio`, p.`umbral_alerta`, p.`fecha_vencimiento`, p.`activo`
FROM `productos` p ORDER BY p.`id`;
--> statement-breakpoint
CREATE UNIQUE INDEX `productos_legacy_id_unique` ON `__new_productos` (`legacy_id`);
--> statement-breakpoint
CREATE TABLE `__new_sesiones_venta` (
	`id` text PRIMARY KEY NOT NULL,
	`legacy_id` integer,
	`fecha` text NOT NULL,
	`total_efectivo` real NOT NULL,
	`monto_recibido` real NOT NULL,
	`vuelto` real NOT NULL,
	`creado_en` text NOT NULL
);
--> statement-breakpoint
INSERT INTO `__new_sesiones_venta`
SELECT lower(printf('%08x-%04x-7%s-%s%s-%s', (CAST(max(0, COALESCE(strftime('%s', date(s.`fecha`), '+12 hours'), 0)) AS integer) * 1000 + (s.`id` % 40000000)) >> 16, (CAST(max(0, COALESCE(strftime('%s', date(s.`fecha`), '+12 hours'), 0)) AS integer) * 1000 + (s.`id` % 40000000)) & 65535,
    substr(hex(randomblob(2)), 1, 3), substr('89ab', 1 + (random() & 3), 1),
    substr(hex(randomblob(2)), 1, 3), hex(randomblob(6)))),
  s.`id`, s.`fecha`, s.`total_efectivo`, s.`monto_recibido`, s.`vuelto`, s.`creado_en`
FROM `sesiones_venta` s ORDER BY s.`id`;
--> statement-breakpoint
CREATE UNIQUE INDEX `sesiones_venta_legacy_id_unique` ON `__new_sesiones_venta` (`legacy_id`);
--> statement-breakpoint
CREATE TABLE `__new_movimientos_almacen` (
	`id` text PRIMARY KEY NOT NULL,
	`legacy_id` integer,
	`producto_id` text NOT NULL,
	`tipo` text NOT NULL,
	`cantidad` real NOT NULL,
	`fecha` text NOT NULL,
	`precio_costo_unitario` real NOT NULL,
	`precio_venta` real,
	`notas` text,
	`anulado` integer DEFAULT false NOT NULL,
	`occurred_at` text,
	FOREIGN KEY (`producto_id`) REFERENCES `__new_productos`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `__new_movimientos_almacen`
SELECT lower(printf('%08x-%04x-7%s-%s%s-%s', (CAST(max(0, COALESCE(strftime('%s', date(m.`fecha`), '+12 hours'), 0)) AS integer) * 1000 + (m.`id` % 40000000)) >> 16, (CAST(max(0, COALESCE(strftime('%s', date(m.`fecha`), '+12 hours'), 0)) AS integer) * 1000 + (m.`id` % 40000000)) & 65535,
    substr(hex(randomblob(2)), 1, 3), substr('89ab', 1 + (random() & 3), 1),
    substr(hex(randomblob(2)), 1, 3), hex(randomblob(6)))),
  m.`id`, p.`id`, m.`tipo`, m.`cantidad`, m.`fecha`, m.`precio_costo_unitario`, m.`precio_venta`,
  m.`notas`, m.`anulado`, NULL
FROM `movimientos_almacen` m LEFT JOIN `__new_productos` p ON p.`legacy_id` = m.`producto_id`
ORDER BY m.`id`;
--> statement-breakpoint
CREATE TABLE `__new_ventas` (
	`id` text PRIMARY KEY NOT NULL,
	`legacy_id` integer,
	`producto_id` text NOT NULL,
	`cantidad` real NOT NULL,
	`precio_aplicado` real NOT NULL,
	`metodo_pago` text NOT NULL,
	`costo_al_vender` real NOT NULL,
	`utilidad` real NOT NULL,
	`fecha` text NOT NULL,
	`descuento_pct` real DEFAULT 0 NOT NULL,
	`es_venta_costo` integer DEFAULT false NOT NULL,
	`anulada` integer DEFAULT false NOT NULL,
	`sesion_id` text,
	`ticket_id` text NOT NULL,
	`occurred_at` text,
	FOREIGN KEY (`producto_id`) REFERENCES `__new_productos`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`sesion_id`) REFERENCES `__new_sesiones_venta`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `__new_ventas`
SELECT lower(printf('%08x-%04x-7%s-%s%s-%s', (CAST(max(0, COALESCE(strftime('%s', date(v.`fecha`), '+12 hours'), 0)) AS integer) * 1000 + (v.`id` % 40000000)) >> 16, (CAST(max(0, COALESCE(strftime('%s', date(v.`fecha`), '+12 hours'), 0)) AS integer) * 1000 + (v.`id` % 40000000)) & 65535,
    substr(hex(randomblob(2)), 1, 3), substr('89ab', 1 + (random() & 3), 1),
    substr(hex(randomblob(2)), 1, 3), hex(randomblob(6)))),
  v.`id`, p.`id`, v.`cantidad`, v.`precio_aplicado`, v.`metodo_pago`, v.`costo_al_vender`, v.`utilidad`,
  v.`fecha`, v.`descuento_pct`, v.`es_venta_costo`, v.`anulada`, s.`id`, COALESCE(s.`id`, ''), NULL
FROM `ventas` v
LEFT JOIN `__new_productos` p ON p.`legacy_id` = v.`producto_id`
LEFT JOIN `__new_sesiones_venta` s ON s.`legacy_id` = v.`sesion_id`
ORDER BY v.`id`;
--> statement-breakpoint
-- Without a cash payment nothing says which lines were sold together: each one is its own ticket.
UPDATE `__new_ventas` SET `ticket_id` = `id` WHERE `ticket_id` = '';
--> statement-breakpoint
CREATE TABLE `__new_gastos` (
	`id` text PRIMARY KEY NOT NULL,
	`legacy_id` integer,
	`tipo` text NOT NULL,
	`concepto` text,
	`monto` real NOT NULL,
	`fecha` text NOT NULL,
	`anulado` integer DEFAULT false NOT NULL
);
--> statement-breakpoint
INSERT INTO `__new_gastos`
SELECT lower(printf('%08x-%04x-7%s-%s%s-%s', (CAST(max(0, COALESCE(strftime('%s', date(g.`fecha`), '+12 hours'), 0)) AS integer) * 1000 + (g.`id` % 40000000)) >> 16, (CAST(max(0, COALESCE(strftime('%s', date(g.`fecha`), '+12 hours'), 0)) AS integer) * 1000 + (g.`id` % 40000000)) & 65535,
    substr(hex(randomblob(2)), 1, 3), substr('89ab', 1 + (random() & 3), 1),
    substr(hex(randomblob(2)), 1, 3), hex(randomblob(6)))),
  g.`id`, g.`tipo`, g.`concepto`, g.`monto`, g.`fecha`, g.`anulado`
FROM `gastos` g ORDER BY g.`id`;
--> statement-breakpoint
-- The CHECK aborts the migration unless every row and every amount came across.
CREATE TABLE `__migration_check` (`ok` integer NOT NULL CHECK (`ok` = 1));
--> statement-breakpoint
INSERT INTO `__migration_check` (`ok`)
SELECT (SELECT count(*) FROM `productos`) = (SELECT count(*) FROM `__new_productos`)
UNION ALL SELECT (SELECT count(*) FROM `sesiones_venta`) = (SELECT count(*) FROM `__new_sesiones_venta`)
UNION ALL SELECT (SELECT count(*) FROM `movimientos_almacen`) = (SELECT count(*) FROM `__new_movimientos_almacen`)
UNION ALL SELECT (SELECT count(*) FROM `ventas`) = (SELECT count(*) FROM `__new_ventas`)
UNION ALL SELECT (SELECT count(*) FROM `gastos`) = (SELECT count(*) FROM `__new_gastos`)
UNION ALL SELECT (SELECT round(total(`cantidad` * `precio_aplicado`) + total(`utilidad`), 4) FROM `ventas`) = (SELECT round(total(`cantidad` * `precio_aplicado`) + total(`utilidad`), 4) FROM `__new_ventas`)
UNION ALL SELECT (SELECT round(total(`cantidad` * `precio_costo_unitario`), 4) FROM `movimientos_almacen`) = (SELECT round(total(`cantidad` * `precio_costo_unitario`), 4) FROM `__new_movimientos_almacen`)
UNION ALL SELECT (SELECT round(total(`monto`), 4) FROM `gastos`) = (SELECT round(total(`monto`), 4) FROM `__new_gastos`);
--> statement-breakpoint
DROP TABLE `__migration_check`;
--> statement-breakpoint
DROP TABLE `ventas`;
--> statement-breakpoint
DROP TABLE `movimientos_almacen`;
--> statement-breakpoint
DROP TABLE `sesiones_venta`;
--> statement-breakpoint
DROP TABLE `gastos`;
--> statement-breakpoint
DROP TABLE `productos`;
--> statement-breakpoint
ALTER TABLE `__new_productos` RENAME TO `productos`;
--> statement-breakpoint
ALTER TABLE `__new_sesiones_venta` RENAME TO `sesiones_venta`;
--> statement-breakpoint
ALTER TABLE `__new_movimientos_almacen` RENAME TO `movimientos_almacen`;
--> statement-breakpoint
ALTER TABLE `__new_ventas` RENAME TO `ventas`;
--> statement-breakpoint
ALTER TABLE `__new_gastos` RENAME TO `gastos`;
--> statement-breakpoint
CREATE UNIQUE INDEX `movimientos_almacen_legacy_id_unique` ON `movimientos_almacen` (`legacy_id`);
--> statement-breakpoint
CREATE UNIQUE INDEX `ventas_legacy_id_unique` ON `ventas` (`legacy_id`);
--> statement-breakpoint
CREATE UNIQUE INDEX `gastos_legacy_id_unique` ON `gastos` (`legacy_id`);
--> statement-breakpoint
CREATE INDEX `idx_movimientos_producto` ON `movimientos_almacen` (`producto_id`);
--> statement-breakpoint
CREATE INDEX `idx_movimientos_fecha` ON `movimientos_almacen` (`fecha`);
--> statement-breakpoint
CREATE INDEX `idx_ventas_ticket` ON `ventas` (`ticket_id`);
--> statement-breakpoint
CREATE INDEX `idx_ventas_producto` ON `ventas` (`producto_id`);
--> statement-breakpoint
CREATE INDEX `idx_ventas_fecha` ON `ventas` (`fecha`);
