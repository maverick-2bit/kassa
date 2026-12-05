CREATE TABLE "portal_auftraege" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"box_id" uuid NOT NULL,
	"mandant_id" uuid NOT NULL,
	"art" varchar(40) NOT NULL,
	"titel" varchar(300) NOT NULL,
	"inhalt" text NOT NULL,
	"signatur" varchar(200) NOT NULL,
	"status" varchar(20) DEFAULT 'offen' NOT NULL,
	"erstellt_am" timestamp with time zone DEFAULT now() NOT NULL,
	"erstellt_von" varchar(200) NOT NULL,
	"gueltig_bis" timestamp with time zone NOT NULL,
	"abgeholt_am" timestamp with time zone,
	"erledigt_am" timestamp with time zone,
	"ergebnis" jsonb
);
--> statement-breakpoint
CREATE TABLE "portal_vorlagen" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" varchar(120) NOT NULL,
	"beschreibung" varchar(500),
	"layout" jsonb NOT NULL,
	"gruppen" integer NOT NULL,
	"artikel" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "portal_auftraege" ADD CONSTRAINT "portal_auftraege_box_id_portal_boxen_id_fk" FOREIGN KEY ("box_id") REFERENCES "public"."portal_boxen"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "portal_auftraege_box_idx" ON "portal_auftraege" USING btree ("box_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "portal_vorlagen_name_idx" ON "portal_vorlagen" USING btree ("name");