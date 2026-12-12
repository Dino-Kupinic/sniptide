CREATE TABLE "winback_email" (
	"user_id" text,
	"step" text,
	"variant" text DEFAULT 'default' NOT NULL,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "winback_email_pkey" PRIMARY KEY("user_id","step")
);
--> statement-breakpoint
CREATE INDEX "winback_email_sent_idx" ON "winback_email" ("sent_at");--> statement-breakpoint
ALTER TABLE "winback_email" ADD CONSTRAINT "winback_email_user_id_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE;