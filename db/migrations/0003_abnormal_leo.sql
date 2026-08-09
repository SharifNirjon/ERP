ALTER TABLE "form" ADD COLUMN "line_items_entity_id" uuid;--> statement-breakpoint
ALTER TABLE "form" ADD COLUMN "line_items_ref_field_key" text;--> statement-breakpoint
ALTER TABLE "form" ADD CONSTRAINT "form_line_items_entity_id_entity_id_fk" FOREIGN KEY ("line_items_entity_id") REFERENCES "public"."entity"("id") ON DELETE no action ON UPDATE no action;