CREATE TABLE `stripe_events` (
	`id` text PRIMARY KEY NOT NULL,
	`type` text NOT NULL,
	`received_at` text NOT NULL,
	`processed_at` text
);
--> statement-breakpoint
ALTER TABLE `plans` ADD `period_end_at` text;--> statement-breakpoint
ALTER TABLE `plans` ADD `stripe_customer_id` text;--> statement-breakpoint
ALTER TABLE `plans` ADD `stripe_subscription_id` text;--> statement-breakpoint
ALTER TABLE `plans` ADD `stripe_status` text;--> statement-breakpoint
ALTER TABLE `plans` ADD `cancel_at_period_end` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `plans` ADD `stripe_event_at` integer;--> statement-breakpoint
CREATE UNIQUE INDEX `plans_stripe_customer_unique` ON `plans` (`stripe_customer_id`);--> statement-breakpoint
CREATE INDEX `plans_stripe_subscription_index` ON `plans` (`stripe_subscription_id`);