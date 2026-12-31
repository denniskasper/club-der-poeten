CREATE TABLE "wiederherstellungen" (
	"mitglied" uuid PRIMARY KEY NOT NULL,
	"kennung" uuid NOT NULL,
	"version" integer NOT NULL,
	"daten" text NOT NULL,
	"seit" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "wiederherstellungen" ADD CONSTRAINT "wiederherstellungen_mitglied_mitglieder_id_fk" FOREIGN KEY ("mitglied") REFERENCES "public"."mitglieder"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wiederherstellungen" ADD CONSTRAINT "wiederherstellungen_version_schluessel_version_fk" FOREIGN KEY ("version") REFERENCES "public"."schluessel"("version") ON DELETE no action ON UPDATE no action;