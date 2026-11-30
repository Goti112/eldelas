CREATE TABLE "collector_runs" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"feed_timestamp" bigint,
	"outcome" text NOT NULL,
	"trips" integer NOT NULL,
	"changes" integer NOT NULL,
	"error" text,
	CONSTRAINT "collector_runs_outcome_check" CHECK ("collector_runs"."outcome" in ('ok', 'stale', 'error'))
);
--> statement-breakpoint
CREATE TABLE "daily_train_summary" (
	"service_date" date NOT NULL,
	"train_number" text NOT NULL,
	"line" text NOT NULL,
	"status" text NOT NULL,
	"final_delay_s" integer,
	"delays" jsonb NOT NULL,
	CONSTRAINT "daily_train_summary_service_date_train_number_pk" PRIMARY KEY("service_date","train_number"),
	CONSTRAINT "daily_train_summary_status_check" CHECK ("daily_train_summary"."status" in ('ran', 'canceled', 'no_data'))
);
--> statement-breakpoint
CREATE TABLE "routes" (
	"route_id" text PRIMARY KEY NOT NULL,
	"short_name" text NOT NULL,
	"long_name" text NOT NULL,
	"color" text
);
--> statement-breakpoint
CREATE TABLE "rt_observations" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"observed_at" timestamp with time zone NOT NULL,
	"trip_id" text NOT NULL,
	"next_stop_id" text,
	"delay_s" integer,
	"status" text NOT NULL,
	CONSTRAINT "rt_observations_status_check" CHECK (status in ('SCHEDULED', 'CANCELED', 'ADDED'))
);
--> statement-breakpoint
CREATE TABLE "scheduled_stop_times" (
	"trip_id" text NOT NULL,
	"stop_sequence" integer NOT NULL,
	"stop_id" text NOT NULL,
	"arrival_s" integer NOT NULL,
	"departure_s" integer NOT NULL,
	CONSTRAINT "scheduled_stop_times_trip_id_stop_sequence_pk" PRIMARY KEY("trip_id","stop_sequence")
);
--> statement-breakpoint
CREATE TABLE "scheduled_trips" (
	"trip_id" text PRIMARY KEY NOT NULL,
	"service_date" date NOT NULL,
	"train_number" text NOT NULL,
	"line" text NOT NULL,
	"route_id" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "stations" (
	"stop_id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"lat" double precision NOT NULL,
	"lon" double precision NOT NULL
);
--> statement-breakpoint
CREATE TABLE "stop_arrivals" (
	"trip_id" text NOT NULL,
	"stop_id" text NOT NULL,
	"service_date" date NOT NULL,
	"train_number" text NOT NULL,
	"line" text NOT NULL,
	"stop_sequence" integer,
	"scheduled_arrival" timestamp with time zone,
	"delay_s" integer NOT NULL,
	"source" text NOT NULL,
	CONSTRAINT "stop_arrivals_trip_id_stop_id_pk" PRIMARY KEY("trip_id","stop_id"),
	CONSTRAINT "stop_arrivals_source_check" CHECK ("stop_arrivals"."source" in ('observed', 'inferred'))
);
--> statement-breakpoint
CREATE TABLE "trip_state" (
	"trip_id" text PRIMARY KEY NOT NULL,
	"next_stop_id" text,
	"delay_s" integer,
	"status" text NOT NULL,
	"last_seen" timestamp with time zone NOT NULL,
	CONSTRAINT "trip_state_status_check" CHECK (status in ('SCHEDULED', 'CANCELED', 'ADDED'))
);
--> statement-breakpoint
ALTER TABLE "scheduled_stop_times" ADD CONSTRAINT "scheduled_stop_times_trip_id_scheduled_trips_trip_id_fk" FOREIGN KEY ("trip_id") REFERENCES "public"."scheduled_trips"("trip_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "rt_observations_observed_at_idx" ON "rt_observations" USING btree ("observed_at");--> statement-breakpoint
CREATE INDEX "scheduled_trips_date_line_idx" ON "scheduled_trips" USING btree ("service_date","line");--> statement-breakpoint
CREATE INDEX "stop_arrivals_date_line_stop_idx" ON "stop_arrivals" USING btree ("service_date","line","stop_id");