CREATE TABLE "reaktionen" (
	"nachricht" uuid NOT NULL,
	"von" uuid NOT NULL,
	"version" integer NOT NULL,
	"daten" text NOT NULL,
	CONSTRAINT "reaktionen_nachricht_von_pk" PRIMARY KEY("nachricht","von")
);
--> statement-breakpoint
CREATE TABLE "versteckte_nachrichten" (
	"nachricht" uuid NOT NULL,
	"mitglied" uuid NOT NULL,
	CONSTRAINT "versteckte_nachrichten_nachricht_mitglied_pk" PRIMARY KEY("nachricht","mitglied")
);
--> statement-breakpoint
ALTER TABLE "nachrichten" ALTER COLUMN "version" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "nachrichten" ALTER COLUMN "daten" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "nachrichten" ADD COLUMN "antwort_auf" uuid;--> statement-breakpoint
ALTER TABLE "reaktionen" ADD CONSTRAINT "reaktionen_nachricht_nachrichten_id_fk" FOREIGN KEY ("nachricht") REFERENCES "public"."nachrichten"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reaktionen" ADD CONSTRAINT "reaktionen_von_mitglieder_id_fk" FOREIGN KEY ("von") REFERENCES "public"."mitglieder"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reaktionen" ADD CONSTRAINT "reaktionen_version_schluessel_version_fk" FOREIGN KEY ("version") REFERENCES "public"."schluessel"("version") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "versteckte_nachrichten" ADD CONSTRAINT "versteckte_nachrichten_nachricht_nachrichten_id_fk" FOREIGN KEY ("nachricht") REFERENCES "public"."nachrichten"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "versteckte_nachrichten" ADD CONSTRAINT "versteckte_nachrichten_mitglied_mitglieder_id_fk" FOREIGN KEY ("mitglied") REFERENCES "public"."mitglieder"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "nachrichten" ADD CONSTRAINT "nachrichten_antwort_auf_nachrichten_id_fk" FOREIGN KEY ("antwort_auf") REFERENCES "public"."nachrichten"("id") ON DELETE no action ON UPDATE no action;