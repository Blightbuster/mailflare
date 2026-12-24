CREATE TABLE `user_folder_orders` (
	`id` varchar(191) NOT NULL,
	`user_id` varchar(191) NOT NULL,
	`parent_id` longtext NOT NULL,
	`folder_ids` longtext NOT NULL,
	`updated_at` bigint NOT NULL,
	CONSTRAINT `user_folder_orders_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `user_folder_orders` ADD CONSTRAINT `user_folder_orders_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `user_folder_orders_user_idx` ON `user_folder_orders` (`user_id`);