CREATE TABLE "broadcast_image" (
	"id" text PRIMARY KEY,
	"broadcast_id" text NOT NULL,
	"content_type" text NOT NULL,
	"width" integer NOT NULL,
	"height" integer NOT NULL,
	"bytes" bytea NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "broadcast_image_broadcast_id_idx" ON "broadcast_image" ("broadcast_id");--> statement-breakpoint
ALTER TABLE "broadcast_image" ADD CONSTRAINT "broadcast_image_broadcast_id_broadcast_id_fkey" FOREIGN KEY ("broadcast_id") REFERENCES "broadcast"("id") ON DELETE CASCADE;