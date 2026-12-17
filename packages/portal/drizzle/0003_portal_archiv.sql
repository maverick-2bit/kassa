CREATE TABLE "portal_archiv" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"box_id" uuid NOT NULL,
	"mandant_id" uuid NOT NULL,
	"kassen_id" varchar(40) NOT NULL,
	"art" varchar(20) NOT NULL,
	"beleg_id" uuid,
	"beleg_nummer" integer,
	"zeitpunkt" timestamp with time zone NOT NULL,
	"maschinenlesbarer_code" text,
	"signatur_ausgefallen" boolean,
	"quelle" varchar(20),
	"auftrag_id" uuid,
	"anzahl_belege" integer,
	"dateiname" varchar(160) NOT NULL,
	"mime" varchar(60) NOT NULL,
	"groesse" integer NOT NULL,
	"sha256" varchar(64) NOT NULL,
	"inhalt" "bytea" NOT NULL,
	"aufbewahren_bis" timestamp with time zone,
	"erstellt_am" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "portal_archiv" ADD CONSTRAINT "portal_archiv_box_id_portal_boxen_id_fk" FOREIGN KEY ("box_id") REFERENCES "public"."portal_boxen"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "portal_archiv_kasse_idx" ON "portal_archiv" USING btree ("box_id","mandant_id","kassen_id","zeitpunkt");--> statement-breakpoint
CREATE UNIQUE INDEX "portal_archiv_beleg_idx" ON "portal_archiv" USING btree ("box_id","beleg_id");