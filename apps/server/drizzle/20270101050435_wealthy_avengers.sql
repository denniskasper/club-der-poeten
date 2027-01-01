CREATE TABLE "ausgaben" (
	"id" uuid PRIMARY KEY NOT NULL,
	"betrag" integer NOT NULL,
	"bezahlt_von" uuid NOT NULL,
	"termin" uuid,
	"eingetragen_von" uuid NOT NULL,
	"zeit" timestamp with time zone NOT NULL,
	"version" integer,
	"daten" text
);
--> statement-breakpoint
CREATE TABLE "beteiligte" (
	"ausgabe" uuid NOT NULL,
	"mitglied" uuid NOT NULL,
	CONSTRAINT "beteiligte_ausgabe_mitglied_pk" PRIMARY KEY("ausgabe","mitglied")
);
--> statement-breakpoint
ALTER TABLE "nachrichten" ADD COLUMN "ausgabe" uuid;--> statement-breakpoint
ALTER TABLE "ausgaben" ADD CONSTRAINT "ausgaben_bezahlt_von_mitglieder_id_fk" FOREIGN KEY ("bezahlt_von") REFERENCES "public"."mitglieder"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ausgaben" ADD CONSTRAINT "ausgaben_termin_termine_id_fk" FOREIGN KEY ("termin") REFERENCES "public"."termine"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ausgaben" ADD CONSTRAINT "ausgaben_eingetragen_von_mitglieder_id_fk" FOREIGN KEY ("eingetragen_von") REFERENCES "public"."mitglieder"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ausgaben" ADD CONSTRAINT "ausgaben_version_schluessel_version_fk" FOREIGN KEY ("version") REFERENCES "public"."schluessel"("version") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "beteiligte" ADD CONSTRAINT "beteiligte_ausgabe_ausgaben_id_fk" FOREIGN KEY ("ausgabe") REFERENCES "public"."ausgaben"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "beteiligte" ADD CONSTRAINT "beteiligte_mitglied_mitglieder_id_fk" FOREIGN KEY ("mitglied") REFERENCES "public"."mitglieder"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "nachrichten" ADD CONSTRAINT "nachrichten_ausgabe_ausgaben_id_fk" FOREIGN KEY ("ausgabe") REFERENCES "public"."ausgaben"("id") ON DELETE no action ON UPDATE no action;