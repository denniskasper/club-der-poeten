CREATE TABLE "antworten" (
	"termin" uuid NOT NULL,
	"mitglied" uuid NOT NULL,
	"antwort" text NOT NULL,
	CONSTRAINT "antworten_termin_mitglied_pk" PRIMARY KEY("termin","mitglied")
);
--> statement-breakpoint
CREATE TABLE "termine" (
	"id" uuid PRIMARY KEY NOT NULL,
	"art" text NOT NULL,
	"titel" text NOT NULL,
	"ort" text,
	"kartenlink" text,
	"notiz" text,
	"organisator" uuid NOT NULL,
	"angelegt_am" timestamp with time zone NOT NULL,
	"abgesagt_am" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "zeitraeume" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"termin" uuid NOT NULL,
	"von" date NOT NULL,
	"bis" date NOT NULL,
	"uhrzeit" text,
	"festgelegt" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
ALTER TABLE "nachrichten" ALTER COLUMN "version" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "nachrichten" ALTER COLUMN "daten" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "nachrichten" ADD COLUMN "termin" uuid;--> statement-breakpoint
ALTER TABLE "antworten" ADD CONSTRAINT "antworten_termin_termine_id_fk" FOREIGN KEY ("termin") REFERENCES "public"."termine"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "antworten" ADD CONSTRAINT "antworten_mitglied_mitglieder_id_fk" FOREIGN KEY ("mitglied") REFERENCES "public"."mitglieder"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "termine" ADD CONSTRAINT "termine_organisator_mitglieder_id_fk" FOREIGN KEY ("organisator") REFERENCES "public"."mitglieder"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zeitraeume" ADD CONSTRAINT "zeitraeume_termin_termine_id_fk" FOREIGN KEY ("termin") REFERENCES "public"."termine"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "zeitraeume_ein_festgelegter" ON "zeitraeume" USING btree ("termin") WHERE "zeitraeume"."festgelegt";--> statement-breakpoint
ALTER TABLE "nachrichten" ADD CONSTRAINT "nachrichten_termin_termine_id_fk" FOREIGN KEY ("termin") REFERENCES "public"."termine"("id") ON DELETE no action ON UPDATE no action;