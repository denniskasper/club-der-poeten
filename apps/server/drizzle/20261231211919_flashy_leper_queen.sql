CREATE TABLE "nachrichten" (
	"id" uuid PRIMARY KEY NOT NULL,
	"nummer" bigint GENERATED ALWAYS AS IDENTITY (sequence name "nachrichten_nummer_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"von" uuid NOT NULL,
	"zeit" timestamp with time zone NOT NULL,
	"version" integer NOT NULL,
	"daten" text NOT NULL,
	CONSTRAINT "nachrichten_nummer_unique" UNIQUE("nummer")
);
--> statement-breakpoint
CREATE TABLE "schluessel" (
	"version" integer PRIMARY KEY NOT NULL,
	"kennung" uuid NOT NULL,
	"von" uuid NOT NULL,
	"seit" timestamp with time zone NOT NULL,
	CONSTRAINT "schluessel_kennung_unique" UNIQUE("kennung")
);
--> statement-breakpoint
ALTER TABLE "nachrichten" ADD CONSTRAINT "nachrichten_von_mitglieder_id_fk" FOREIGN KEY ("von") REFERENCES "public"."mitglieder"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "nachrichten" ADD CONSTRAINT "nachrichten_version_schluessel_version_fk" FOREIGN KEY ("version") REFERENCES "public"."schluessel"("version") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schluessel" ADD CONSTRAINT "schluessel_von_mitglieder_id_fk" FOREIGN KEY ("von") REFERENCES "public"."mitglieder"("id") ON DELETE no action ON UPDATE no action;