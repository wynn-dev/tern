CREATE TABLE `dismissed_subscriptions` (
	`key` text PRIMARY KEY
);
--> statement-breakpoint
CREATE TABLE `subscriptions` (
	`id` integer PRIMARY KEY,
	`name` text NOT NULL,
	`amount` integer NOT NULL,
	`currency` text NOT NULL,
	`cadence` text NOT NULL,
	`anchor` text NOT NULL,
	`active` integer DEFAULT true NOT NULL,
	`suggestion_key` text UNIQUE,
	`settled_through` text
);
