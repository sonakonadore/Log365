CREATE TABLE `group_diary_push_jobs` (
	`entry_version` text NOT NULL,
	`device` text NOT NULL,
	`recipient` text NOT NULL,
	`group_id` text NOT NULL,
	`day` text NOT NULL,
	`author` text NOT NULL,
	`created` integer NOT NULL,
	`lease` integer DEFAULT 0 NOT NULL,
	PRIMARY KEY(`entry_version`, `device`),
	FOREIGN KEY (`group_id`,`day`,`author`) REFERENCES `group_diary_entries`(`group_id`,`day`,`author`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `group_diary_push_jobs_created` ON `group_diary_push_jobs` (`created`);