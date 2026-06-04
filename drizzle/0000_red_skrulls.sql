CREATE TABLE `inventory_slots` (
	`id` text PRIMARY KEY NOT NULL,
	`machine_id` text NOT NULL,
	`code` text NOT NULL,
	`product_id` text,
	`capacity` integer DEFAULT 10 NOT NULL,
	`quantity` integer DEFAULT 0 NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`machine_id`) REFERENCES `machines`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `inventory_slots_machine_code_unique` ON `inventory_slots` (`machine_id`,`code`);--> statement-breakpoint
CREATE INDEX `inventory_slots_product_id_idx` ON `inventory_slots` (`product_id`);--> statement-breakpoint
CREATE TABLE `locations` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`address` text,
	`city` text,
	`region` text,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch()) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `machines` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`model` text,
	`serial_number` text NOT NULL,
	`status` text DEFAULT 'OFFLINE' NOT NULL,
	`location_id` text,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`location_id`) REFERENCES `locations`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `machines_serial_number_unique` ON `machines` (`serial_number`);--> statement-breakpoint
CREATE INDEX `machines_location_id_idx` ON `machines` (`location_id`);--> statement-breakpoint
CREATE INDEX `machines_status_idx` ON `machines` (`status`);--> statement-breakpoint
CREATE TABLE `products` (
	`id` text PRIMARY KEY NOT NULL,
	`sku` text NOT NULL,
	`name` text NOT NULL,
	`description` text,
	`category` text,
	`unit_price_cents` integer NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch()) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `products_sku_unique` ON `products` (`sku`);--> statement-breakpoint
CREATE TABLE `sales_transactions` (
	`id` text PRIMARY KEY NOT NULL,
	`machine_id` text NOT NULL,
	`slot_id` text,
	`product_id` text,
	`quantity` integer DEFAULT 1 NOT NULL,
	`unit_price_cents` integer NOT NULL,
	`total_cents` integer NOT NULL,
	`payment_method` text DEFAULT 'UNKNOWN' NOT NULL,
	`status` text DEFAULT 'COMPLETED' NOT NULL,
	`occurred_at` integer DEFAULT (unixepoch()) NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`machine_id`) REFERENCES `machines`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`slot_id`) REFERENCES `inventory_slots`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `sales_transactions_machine_id_idx` ON `sales_transactions` (`machine_id`);--> statement-breakpoint
CREATE INDEX `sales_transactions_product_id_idx` ON `sales_transactions` (`product_id`);--> statement-breakpoint
CREATE INDEX `sales_transactions_occurred_at_idx` ON `sales_transactions` (`occurred_at`);