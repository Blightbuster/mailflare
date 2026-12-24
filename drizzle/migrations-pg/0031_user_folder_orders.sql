CREATE TABLE "user_folder_orders" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"parent_id" text NOT NULL,
	"folder_ids" text NOT NULL,
	"updated_at" bigint NOT NULL
);
--> statement-breakpoint
ALTER TABLE "user_folder_orders" ADD CONSTRAINT "user_folder_orders_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "user_folder_orders_user_idx" ON "user_folder_orders" USING btree ("user_id");