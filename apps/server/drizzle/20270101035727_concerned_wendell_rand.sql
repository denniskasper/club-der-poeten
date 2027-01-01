CREATE TABLE "kommentare" (
	"id" uuid PRIMARY KEY NOT NULL,
	"nummer" bigint GENERATED ALWAYS AS IDENTITY (sequence name "kommentare_nummer_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"termin" uuid NOT NULL,
	"von" uuid NOT NULL,
	"zeit" timestamp with time zone NOT NULL,
	"version" integer NOT NULL,
	"daten" text NOT NULL,
	CONSTRAINT "kommentare_nummer_unique" UNIQUE("nummer")
);
--> statement-breakpoint
ALTER TABLE "kommentare" ADD CONSTRAINT "kommentare_termin_termine_id_fk" FOREIGN KEY ("termin") REFERENCES "public"."termine"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kommentare" ADD CONSTRAINT "kommentare_von_mitglieder_id_fk" FOREIGN KEY ("von") REFERENCES "public"."mitglieder"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kommentare" ADD CONSTRAINT "kommentare_version_schluessel_version_fk" FOREIGN KEY ("version") REFERENCES "public"."schluessel"("version") ON DELETE no action ON UPDATE no action;