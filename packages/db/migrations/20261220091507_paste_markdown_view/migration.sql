CREATE TYPE "markdown_view" AS ENUM('rendered', 'source');--> statement-breakpoint
ALTER TABLE "paste" ADD COLUMN "markdown_view" "markdown_view" DEFAULT 'rendered'::"markdown_view" NOT NULL;