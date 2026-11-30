-- Rules every writer already follows, now held by the database. Each constraint is added NOT VALID:
-- Postgres checks every new and updated row from now on without scanning the table under a lock
-- at startup. A later release runs VALIDATE CONSTRAINT once the rows written before this one are
-- known to pass.
--
-- A paste that Restore and a reveal raced on could come back live with burned_at still set and
-- burn after read on. It gets what Restore gives a burned paste: private, burn after read off.
UPDATE "paste" SET "burned_at" = NULL, "burn_after_read" = false, "visibility" = 'private'
  WHERE "burned_at" IS NOT NULL AND "deleted_at" IS NULL;--> statement-breakpoint
ALTER TABLE "paste" ADD CONSTRAINT "paste_burned_in_trash" CHECK ("burned_at" IS NULL OR "deleted_at" IS NOT NULL) NOT VALID;--> statement-breakpoint
ALTER TABLE "paste" ADD CONSTRAINT "paste_encrypted_not_public" CHECK ("encryption_key_id" IS NULL OR "visibility" <> 'public') NOT VALID;--> statement-breakpoint
ALTER TABLE "paste" ADD CONSTRAINT "paste_legal_hold_withheld" CHECK (("legal_hold_case" IS NULL) = ("legal_hold_at" IS NULL) AND ("legal_hold_case" IS NULL OR "moderation_state" IN ('quarantined', 'removed'))) NOT VALID;--> statement-breakpoint
ALTER TABLE "paste_file" ADD CONSTRAINT "paste_file_line_range" CHECK (("start_line" IS NULL AND "end_line" IS NULL) OR ("start_line" IS NOT NULL AND "end_line" IS NOT NULL AND "start_line" >= 1 AND "end_line" >= "start_line")) NOT VALID;
