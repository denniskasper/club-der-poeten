CREATE TABLE "erinnerungen" (
	"anlass" text NOT NULL,
	"bezug" uuid NOT NULL,
	"mitglied" uuid NOT NULL,
	"seit" timestamp with time zone NOT NULL,
	"verschickt_am" timestamp with time zone NOT NULL,
	CONSTRAINT "erinnerungen_anlass_bezug_mitglied_seit_pk" PRIMARY KEY("anlass","bezug","mitglied","seit")
);
--> statement-breakpoint
ALTER TABLE "termine" ADD COLUMN "feststeht_seit" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "zeitraeume" ADD COLUMN "vorgeschlagen_am" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "erinnerungen" ADD CONSTRAINT "erinnerungen_mitglied_mitglieder_id_fk" FOREIGN KEY ("mitglied") REFERENCES "public"."mitglieder"("id") ON DELETE no action ON UPDATE no action;