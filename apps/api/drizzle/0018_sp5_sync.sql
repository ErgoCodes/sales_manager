ALTER TABLE "devices" ADD COLUMN "last_sync_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "devices" ADD COLUMN "last_reported_pending" integer;--> statement-breakpoint
ALTER TABLE "sales" ADD COLUMN "adopted_by" uuid;--> statement-breakpoint
ALTER TABLE "sales" ADD COLUMN "sync_flags" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "sales" ADD CONSTRAINT "sales_adopted_by_fk" FOREIGN KEY ("adopted_by","tenant_id") REFERENCES "public"."users"("id","tenant_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "devices" ADD CONSTRAINT "devices_last_reported_pending_check" CHECK ("devices"."last_reported_pending" >= 0);--> statement-breakpoint
ALTER TABLE "sales" ADD CONSTRAINT "sales_sync_flags_check" CHECK ("sync_flags" <@ array['stock_shortfall', 'clock_adjusted', 'authorized_by_lease', 'adopted']::text[]);