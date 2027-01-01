CREATE TABLE "stimmen" (
	"zeitraum" uuid NOT NULL,
	"mitglied" uuid NOT NULL,
	"stimme" text NOT NULL,
	CONSTRAINT "stimmen_zeitraum_mitglied_pk" PRIMARY KEY("zeitraum","mitglied")
);
--> statement-breakpoint
ALTER TABLE "stimmen" ADD CONSTRAINT "stimmen_zeitraum_zeitraeume_id_fk" FOREIGN KEY ("zeitraum") REFERENCES "public"."zeitraeume"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stimmen" ADD CONSTRAINT "stimmen_mitglied_mitglieder_id_fk" FOREIGN KEY ("mitglied") REFERENCES "public"."mitglieder"("id") ON DELETE no action ON UPDATE no action;