CREATE TABLE "mitglieder" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"dabei_seit" timestamp with time zone NOT NULL
);
