ALTER TABLE "mitglieder" ALTER COLUMN "email" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "mitglieder" ADD COLUMN "ausgeschieden_am" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "schluessel" ADD COLUMN "vorheriger" text;--> statement-breakpoint
ALTER TABLE "schluessel" ADD COLUMN "gesperrt_am" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "schluessel" ADD COLUMN "entfernt_am" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "sitzungen" ADD COLUMN "name" text;--> statement-breakpoint
ALTER TABLE "sitzungen" ADD COLUMN "zuletzt" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "sitzungen" ADD COLUMN "ausweis" text;--> statement-breakpoint
ALTER TABLE "sitzungen" ADD COLUMN "ausweis_version" integer;--> statement-breakpoint
ALTER TABLE "sitzungen" ADD COLUMN "umschlag" text;--> statement-breakpoint
ALTER TABLE "sitzungen" ADD COLUMN "umschlag_version" integer;--> statement-breakpoint
ALTER TABLE "wiederherstellungen" ADD COLUMN "ausweis" text;--> statement-breakpoint
ALTER TABLE "wiederherstellungen" ADD COLUMN "ausweis_version" integer;--> statement-breakpoint
ALTER TABLE "wiederherstellungen" ADD COLUMN "umschlag" text;--> statement-breakpoint
ALTER TABLE "wiederherstellungen" ADD COLUMN "umschlag_version" integer;