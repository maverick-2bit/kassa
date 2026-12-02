CREATE TABLE "portal_alarme" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"box_id" uuid NOT NULL,
	"schluessel" varchar(300) NOT NULL,
	"code" varchar(40) NOT NULL,
	"ziel" varchar(250),
	"stufe" varchar(10) NOT NULL,
	"text" varchar(400) NOT NULL,
	"erkannt_am" timestamp with time zone NOT NULL,
	"zuletzt_gesehen_am" timestamp with time zone NOT NULL,
	"ausgeloest_am" timestamp with time zone,
	"letzte_benachrichtigung_am" timestamp with time zone,
	"quittiert_am" timestamp with time zone,
	"quittiert_von" varchar(200),
	"behoben_am" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "portal_alarme" ADD CONSTRAINT "portal_alarme_box_id_portal_boxen_id_fk" FOREIGN KEY ("box_id") REFERENCES "public"."portal_boxen"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "portal_alarme_offen_idx" ON "portal_alarme" USING btree ("box_id","schluessel") WHERE "portal_alarme"."behoben_am" IS NULL;--> statement-breakpoint
CREATE INDEX "portal_alarme_box_idx" ON "portal_alarme" USING btree ("box_id","behoben_am");