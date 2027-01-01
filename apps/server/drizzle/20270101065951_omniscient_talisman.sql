ALTER TABLE "ausgaben" ADD COLUMN "datei" uuid;--> statement-breakpoint
ALTER TABLE "nachrichten" ADD COLUMN "zahlung" uuid;--> statement-breakpoint
ALTER TABLE "zahlungen" ADD COLUMN "nachweis" uuid;--> statement-breakpoint
ALTER TABLE "zahlungen" ADD COLUMN "nachweis_version" integer;--> statement-breakpoint
ALTER TABLE "zahlungen" ADD COLUMN "nachweis_daten" text;--> statement-breakpoint
ALTER TABLE "zahlungen" ADD COLUMN "im_chat" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "ausgaben" ADD CONSTRAINT "ausgaben_datei_dateien_id_fk" FOREIGN KEY ("datei") REFERENCES "public"."dateien"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "nachrichten" ADD CONSTRAINT "nachrichten_zahlung_zahlungen_id_fk" FOREIGN KEY ("zahlung") REFERENCES "public"."zahlungen"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zahlungen" ADD CONSTRAINT "zahlungen_nachweis_dateien_id_fk" FOREIGN KEY ("nachweis") REFERENCES "public"."dateien"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zahlungen" ADD CONSTRAINT "zahlungen_nachweis_version_schluessel_version_fk" FOREIGN KEY ("nachweis_version") REFERENCES "public"."schluessel"("version") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ausgaben" ADD CONSTRAINT "ausgaben_datei_unique" UNIQUE("datei");--> statement-breakpoint
ALTER TABLE "nachrichten" ADD CONSTRAINT "nachrichten_zahlung_unique" UNIQUE("zahlung");--> statement-breakpoint
ALTER TABLE "zahlungen" ADD CONSTRAINT "zahlungen_nachweis_unique" UNIQUE("nachweis");