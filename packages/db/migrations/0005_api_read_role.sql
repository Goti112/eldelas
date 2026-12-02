-- Read-only role for apps/api. In production the migration user cannot create roles, so the
-- role is created once by an admin beforehand (CREATE ROLE eldelas_api NOLOGIN) and this
-- block skips it. The password is set out of band too, never in a migration.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'eldelas_api') THEN
    CREATE ROLE eldelas_api NOLOGIN;
  END IF;
EXCEPTION WHEN duplicate_object OR unique_violation THEN
  NULL; -- created concurrently by another database in the same cluster
END
$$;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO eldelas_api;
--> statement-breakpoint
GRANT SELECT ON stations, routes, scheduled_trips, scheduled_stop_times, trip_state, rt_observations, stop_arrivals, daily_train_summary TO eldelas_api;
--> statement-breakpoint
CREATE POLICY api_read ON stations FOR SELECT TO eldelas_api USING (true);
--> statement-breakpoint
CREATE POLICY api_read ON routes FOR SELECT TO eldelas_api USING (true);
--> statement-breakpoint
CREATE POLICY api_read ON scheduled_trips FOR SELECT TO eldelas_api USING (true);
--> statement-breakpoint
CREATE POLICY api_read ON scheduled_stop_times FOR SELECT TO eldelas_api USING (true);
--> statement-breakpoint
CREATE POLICY api_read ON trip_state FOR SELECT TO eldelas_api USING (true);
--> statement-breakpoint
CREATE POLICY api_read ON rt_observations FOR SELECT TO eldelas_api USING (true);
--> statement-breakpoint
CREATE POLICY api_read ON stop_arrivals FOR SELECT TO eldelas_api USING (true);
--> statement-breakpoint
CREATE POLICY api_read ON daily_train_summary FOR SELECT TO eldelas_api USING (true);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS daily_train_summary_train_date_idx ON daily_train_summary (train_number, service_date);
