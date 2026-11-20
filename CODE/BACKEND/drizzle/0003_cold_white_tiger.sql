CREATE TABLE "outbox_events" (
	"id" varchar(191) PRIMARY KEY NOT NULL,
	"topic" varchar(191) NOT NULL,
	"payload" json NOT NULL,
	"status" varchar(20) DEFAULT 'PENDING' NOT NULL,
	"retry_count" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"createdAt" timestamp DEFAULT now() NOT NULL,
	"processedAt" timestamp
);
--> statement-breakpoint
CREATE INDEX "outbox_status_idx" ON "outbox_events" USING btree ("status");--> statement-breakpoint
CREATE INDEX "outbox_createdAt_idx" ON "outbox_events" USING btree ("createdAt");--> statement-breakpoint
CREATE UNIQUE INDEX "payout_tournament_user_pos_unique" ON "payout" USING btree ("tournamentId","userId","position");