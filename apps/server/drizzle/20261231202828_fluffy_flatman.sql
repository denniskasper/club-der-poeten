CREATE TABLE "codes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"hash" text NOT NULL,
	"email" text NOT NULL,
	"einladung" uuid,
	"name" text,
	"angefordert_am" timestamp with time zone NOT NULL,
	"versuche" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "einladungen" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"hash" text NOT NULL,
	"von" uuid NOT NULL,
	"laeuft_ab" timestamp with time zone NOT NULL,
	"benutzt_am" timestamp with time zone,
	"zurueckgezogen_am" timestamp with time zone,
	CONSTRAINT "einladungen_hash_unique" UNIQUE("hash")
);
--> statement-breakpoint
CREATE TABLE "sitzungen" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"hash" text NOT NULL,
	"mitglied" uuid NOT NULL,
	"seit" timestamp with time zone NOT NULL,
	CONSTRAINT "sitzungen_hash_unique" UNIQUE("hash")
);
--> statement-breakpoint
ALTER TABLE "mitglieder" ADD COLUMN "email" text NOT NULL;--> statement-breakpoint
ALTER TABLE "codes" ADD CONSTRAINT "codes_einladung_einladungen_id_fk" FOREIGN KEY ("einladung") REFERENCES "public"."einladungen"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "einladungen" ADD CONSTRAINT "einladungen_von_mitglieder_id_fk" FOREIGN KEY ("von") REFERENCES "public"."mitglieder"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sitzungen" ADD CONSTRAINT "sitzungen_mitglied_mitglieder_id_fk" FOREIGN KEY ("mitglied") REFERENCES "public"."mitglieder"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mitglieder" ADD CONSTRAINT "mitglieder_email_unique" UNIQUE("email");