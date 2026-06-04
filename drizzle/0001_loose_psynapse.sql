CREATE TABLE `telemetry_events` (
	`id` text PRIMARY KEY NOT NULL,
	`machine_id` text NOT NULL,
	`status` text NOT NULL,
	`error_code` text,
	`message` text,
	`reported_stock` text,
	`reported_at` integer DEFAULT (unixepoch()) NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`machine_id`) REFERENCES `machines`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `telemetry_events_machine_id_idx` ON `telemetry_events` (`machine_id`);--> statement-breakpoint
CREATE INDEX `telemetry_events_reported_at_idx` ON `telemetry_events` (`reported_at`);--> statement-breakpoint
CREATE INDEX `telemetry_events_machine_reported_idx` ON `telemetry_events` (`machine_id`,`reported_at`);--> statement-breakpoint
ALTER TABLE `machines` ADD `last_seen_at` integer;--> statement-breakpoint
ALTER TABLE `machines` ADD `last_reported_status` text;--> statement-breakpoint
CREATE INDEX `machines_last_seen_at_idx` ON `machines` (`last_seen_at`);