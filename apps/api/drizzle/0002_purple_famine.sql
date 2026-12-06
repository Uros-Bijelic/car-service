CREATE TYPE "public"."user_roles" AS ENUM('admin', 'customer', 'mechanic');--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "role" "user_roles" DEFAULT 'customer' NOT NULL;