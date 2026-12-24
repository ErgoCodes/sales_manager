CREATE TABLE `server_stock` (
	`product_id` text PRIMARY KEY NOT NULL,
	`quantity` real NOT NULL
);
--> statement-breakpoint
CREATE TABLE `sync_leases` (
	`id` text PRIMARY KEY NOT NULL,
	`token` text NOT NULL,
	`expires_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `sync_operations` (
	`seq` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`id` text NOT NULL,
	`aggregate_id` text NOT NULL,
	`kind` text NOT NULL,
	`op` text NOT NULL,
	`result` text,
	`row_ids` text NOT NULL,
	`status` text NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`not_before` text,
	`applied_at` text,
	`code` text,
	`flags` text NOT NULL,
	`stock_deltas` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `sync_operations_id_unique` ON `sync_operations` (`id`);--> statement-breakpoint
CREATE INDEX `idx_sync_operations_aggregate` ON `sync_operations` (`aggregate_id`);--> statement-breakpoint
CREATE INDEX `idx_sync_operations_status` ON `sync_operations` (`status`);--> statement-breakpoint
CREATE INDEX `idx_sync_operations_applied` ON `sync_operations` (`applied_at`);--> statement-breakpoint
CREATE TABLE `sync_state` (
	`id` integer PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`tenant_name` text NOT NULL,
	`location_id` text NOT NULL,
	`location_name` text NOT NULL,
	`currency` text NOT NULL,
	`time_zone` text NOT NULL,
	`user_id` text NOT NULL,
	`permissions` text,
	`lease_id` text,
	`lease_expires_at` text,
	`as_of` text NOT NULL,
	`etag` text,
	`linked_at` text NOT NULL,
	`last_sync_at` text NOT NULL
);
