DROP INDEX `pairings_user_index`;--> statement-breakpoint
DROP TABLE `pairings`;--> statement-breakpoint
CREATE TABLE `pairings` (
	`relay_id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`desktop_public_key` text NOT NULL,
	`phone_public_key` text,
	`verifier` text NOT NULL,
	`expires_at` text NOT NULL,
	`consumed_at` text,
	`created_at` text NOT NULL,
	`revoked_at` text,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);--> statement-breakpoint
CREATE INDEX `pairings_user_index` ON `pairings` (`user_id`);
