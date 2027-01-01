CREATE TABLE "pushempfaenger" (
	"sitzung" uuid PRIMARY KEY NOT NULL,
	"endpunkt" text NOT NULL,
	"p256dh" text NOT NULL,
	"auth" text NOT NULL,
	CONSTRAINT "pushempfaenger_endpunkt_unique" UNIQUE("endpunkt")
);
--> statement-breakpoint
CREATE TABLE "pushschluessel" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"oeffentlich" text NOT NULL,
	"geheim" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "pushempfaenger" ADD CONSTRAINT "pushempfaenger_sitzung_sitzungen_id_fk" FOREIGN KEY ("sitzung") REFERENCES "public"."sitzungen"("id") ON DELETE cascade ON UPDATE no action;