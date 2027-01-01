CREATE TABLE "zahlungen" (
	"id" uuid PRIMARY KEY NOT NULL,
	"von" uuid NOT NULL,
	"an" uuid NOT NULL,
	"betrag" integer NOT NULL,
	"art" text NOT NULL,
	"version" integer,
	"daten" text,
	"status" text,
	"wieder_ab" timestamp with time zone,
	"angekommen" integer,
	"eingetragen" integer,
	"ablehnungen" integer DEFAULT 0 NOT NULL,
	"eingetragen_von" uuid NOT NULL,
	"zeit" timestamp with time zone NOT NULL,
	"geloescht" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
ALTER TABLE "zahlungen" ADD CONSTRAINT "zahlungen_von_mitglieder_id_fk" FOREIGN KEY ("von") REFERENCES "public"."mitglieder"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zahlungen" ADD CONSTRAINT "zahlungen_an_mitglieder_id_fk" FOREIGN KEY ("an") REFERENCES "public"."mitglieder"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zahlungen" ADD CONSTRAINT "zahlungen_version_schluessel_version_fk" FOREIGN KEY ("version") REFERENCES "public"."schluessel"("version") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zahlungen" ADD CONSTRAINT "zahlungen_eingetragen_von_mitglieder_id_fk" FOREIGN KEY ("eingetragen_von") REFERENCES "public"."mitglieder"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "zahlungen_eine_unbestaetigte" ON "zahlungen" USING btree ("von","an") WHERE "zahlungen"."status" IS NOT NULL AND NOT "zahlungen"."geloescht";