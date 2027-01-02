CREATE TABLE "geraetecodes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"hash" text NOT NULL,
	"sitzung" uuid NOT NULL,
	"version" integer NOT NULL,
	"laeuft_ab" timestamp with time zone NOT NULL,
	"angemeldet" text,
	CONSTRAINT "geraetecodes_hash_unique" UNIQUE("hash")
);
--> statement-breakpoint
ALTER TABLE "geraetecodes" ADD CONSTRAINT "geraetecodes_sitzung_sitzungen_id_fk" FOREIGN KEY ("sitzung") REFERENCES "public"."sitzungen"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "geraetecodes" ADD CONSTRAINT "geraetecodes_version_schluessel_version_fk" FOREIGN KEY ("version") REFERENCES "public"."schluessel"("version") ON DELETE no action ON UPDATE no action;