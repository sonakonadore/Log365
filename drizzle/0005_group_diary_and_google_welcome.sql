CREATE TABLE `google_calendar_welcome` (
	`owner` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
CREATE TABLE `group_diary_entries` (
	`group_id` text NOT NULL,
	`day` text NOT NULL,
	`author` text NOT NULL,
	`content` text NOT NULL,
	`version` text NOT NULL,
	PRIMARY KEY(`group_id`, `day`, `author`),
	FOREIGN KEY (`group_id`) REFERENCES `share_calendars`(`id`) ON UPDATE no action ON DELETE cascade
);
