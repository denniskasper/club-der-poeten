CREATE TABLE "dateien" (
	"id" uuid PRIMARY KEY NOT NULL,
	"von" uuid NOT NULL,
	"version" integer NOT NULL,
	"zeit" timestamp with time zone NOT NULL,
	"benutzt" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
ALTER TABLE "nachrichten" ADD COLUMN "datei" uuid;--> statement-breakpoint
ALTER TABLE "dateien" ADD CONSTRAINT "dateien_von_mitglieder_id_fk" FOREIGN KEY ("von") REFERENCES "public"."mitglieder"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dateien" ADD CONSTRAINT "dateien_version_schluessel_version_fk" FOREIGN KEY ("version") REFERENCES "public"."schluessel"("version") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "nachrichten" ADD CONSTRAINT "nachrichten_datei_dateien_id_fk" FOREIGN KEY ("datei") REFERENCES "public"."dateien"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "nachrichten" ADD CONSTRAINT "nachrichten_datei_unique" UNIQUE("datei");