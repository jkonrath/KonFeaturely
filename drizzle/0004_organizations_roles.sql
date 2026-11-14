CREATE TABLE `invitations` (
	`id` text PRIMARY KEY NOT NULL,
	`sandbox_id` text NOT NULL,
	`email` text NOT NULL,
	`role` text NOT NULL,
	`token_hash` text NOT NULL,
	`inviter_type` text NOT NULL,
	`inviter_id` text NOT NULL,
	`inviter_name` text,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`accepted_at` integer,
	`revoked_at` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `invitations_token_hash` ON `invitations` (`token_hash`);
--> statement-breakpoint
CREATE INDEX `invitations_sandbox_created` ON `invitations` (`sandbox_id`,`created_at`);
--> statement-breakpoint
CREATE TABLE `members` (
	`id` text PRIMARY KEY NOT NULL,
	`sandbox_id` text NOT NULL,
	`user_id` text NOT NULL,
	`role` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `members_sandbox_user` ON `members` (`sandbox_id`,`user_id`);
--> statement-breakpoint
CREATE INDEX `members_sandbox_created` ON `members` (`sandbox_id`,`created_at`);
--> statement-breakpoint
CREATE TABLE `users` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text,
	`email` text NOT NULL,
	`email_verified` integer DEFAULT false NOT NULL,
	`image` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `users_email` ON `users` (`email`);
--> statement-breakpoint
ALTER TABLE `events` ALTER COLUMN "project_id" TO "project_id" text;
--> statement-breakpoint
ALTER TABLE `events` ADD `sandbox_id` text;
--> statement-breakpoint
ALTER TABLE `events` ADD `actor_type` text;
--> statement-breakpoint
ALTER TABLE `events` ADD `actor_id` text;
--> statement-breakpoint
ALTER TABLE `events` ADD `actor_name` text;
--> statement-breakpoint
ALTER TABLE `api_keys` ADD `role` text;
--> statement-breakpoint
ALTER TABLE `environments` ADD `protected` integer DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE `environments` ADD `allowed_roles` text DEFAULT '[]' NOT NULL;
--> statement-breakpoint
ALTER TABLE `sandboxes` ADD `slug` text;
--> statement-breakpoint
ALTER TABLE `sandboxes` ADD `name` text DEFAULT 'Sandbox' NOT NULL;
--> statement-breakpoint
ALTER TABLE `sandboxes` ADD `claimed_at` integer;
--> statement-breakpoint
ALTER TABLE `sandboxes` ADD `updated_at` integer;
--> statement-breakpoint
-- Backfill: existing sandboxes get a slug; existing server keys are admin keys;
-- existing events get their organization and their API key as the actor.
UPDATE `sandboxes` SET `slug` = 'sandbox-' || lower(substr(`id`, 5)), `updated_at` = `created_at` WHERE `slug` IS NULL;
--> statement-breakpoint
UPDATE `api_keys` SET `role` = 'admin' WHERE `type` = 'server' AND `role` IS NULL;
--> statement-breakpoint
UPDATE `events` SET `sandbox_id` = (SELECT `sandbox_id` FROM `projects` WHERE `projects`.`id` = `events`.`project_id`) WHERE `sandbox_id` IS NULL;
--> statement-breakpoint
UPDATE `events` SET `actor_type` = 'api_key', `actor_id` = `actor_key_id`, `actor_name` = (SELECT `name` FROM `api_keys` WHERE `api_keys`.`id` = `events`.`actor_key_id`) WHERE `actor_type` IS NULL AND `actor_key_id` IS NOT NULL;
--> statement-breakpoint
CREATE INDEX `events_sandbox_created` ON `events` (`sandbox_id`,`created_at`);
--> statement-breakpoint
CREATE UNIQUE INDEX `sandboxes_slug` ON `sandboxes` (`slug`);
