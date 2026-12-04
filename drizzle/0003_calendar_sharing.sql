CREATE TABLE `share_calendars` (
	`id` text PRIMARY KEY NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	`state` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `share_friends` (
	`first` text NOT NULL,
	`second` text NOT NULL,
	`requester` text NOT NULL,
	`accepted` integer DEFAULT 0 NOT NULL,
	PRIMARY KEY(`first`, `second`)
);
--> statement-breakpoint
CREATE INDEX `share_friends_second` ON `share_friends` (`second`);--> statement-breakpoint
CREATE TABLE `share_private_events` (
	`owner` text NOT NULL,
	`event` text NOT NULL,
	PRIMARY KEY(`owner`, `event`)
);
--> statement-breakpoint
CREATE TABLE `share_profiles` (
	`owner` text PRIMARY KEY NOT NULL,
	`code` text NOT NULL,
	`name` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `share_profiles_code_unique` ON `share_profiles` (`code`);