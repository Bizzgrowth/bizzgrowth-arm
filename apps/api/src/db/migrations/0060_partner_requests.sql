CREATE TABLE "partner_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_name" text NOT NULL,
	"nit" text,
	"contact_name" text NOT NULL,
	"contact_role" text,
	"email" text NOT NULL,
	"phone" text NOT NULL,
	"cities" text NOT NULL,
	"property_range" text NOT NULL,
	"site_or_social" text,
	"message" text,
	"status" text DEFAULT 'new' NOT NULL,
	"consent_at" timestamp with time zone NOT NULL,
	"ip" text,
	"user_agent" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "partner_requests_status_check" CHECK (status IN ('new', 'contacted', 'approved', 'rejected')),
	CONSTRAINT "partner_requests_property_range_check" CHECK (property_range IN ('1-20', '21-100', '101-500', '500+'))
);
--> statement-breakpoint
CREATE INDEX "idx_partner_requests_status_created" ON "partner_requests" USING btree ("status","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_partner_requests_email" ON "partner_requests" USING btree ("email");