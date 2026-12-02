CREATE TABLE `user_resumes` (
	`id` text PRIMARY KEY NOT NULL,
	`filename` text NOT NULL,
	`extracted_text` text NOT NULL,
	`lines_json` text NOT NULL,
	`uploaded_at` text NOT NULL
);
--> statement-breakpoint
ALTER TABLE `application_answers` ADD `required` integer DEFAULT false NOT NULL;