CREATE OR REPLACE FUNCTION collector.json_int(p_value jsonb) RETURNS integer
LANGUAGE sql IMMUTABLE
SET search_path = pg_catalog
AS $$
  SELECT CASE
    WHEN jsonb_typeof(p_value) = 'number'
      AND p_value::text::numeric BETWEEN -2147483648 AND 2147483647
    THEN round(p_value::text::numeric)::integer
  END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION collector.write_arrivals(p_observed_at timestamptz) RETURNS integer
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_count integer;
BEGIN
  INSERT INTO stop_arrivals (
    trip_id, stop_id, service_date, train_number, line,
    stop_sequence, scheduled_arrival, delay_s, source
  )
  SELECT DISTINCT ON (a.trip_id, a.stop_id)
    a.trip_id,
    a.stop_id,
    d.service_date,
    m[2],
    m[3],
    st.stop_sequence,
    CASE WHEN t.trip_id IS NOT NULL AND st.arrival_s IS NOT NULL THEN
      ((t.service_date + time '12:00') AT TIME ZONE 'Europe/Madrid')
        - interval '12 hours' + st.arrival_s * interval '1 second'
    END,
    a.delay_s,
    a.source
  FROM arrivals a
  CROSS JOIN LATERAL regexp_match(a.trip_id, '^(\d{4}[A-Z])(\d{5})([A-Za-z0-9]+)$') AS m
  LEFT JOIN scheduled_trips t ON t.trip_id = a.trip_id
  LEFT JOIN LATERAL (
    SELECT s.stop_sequence, s.arrival_s FROM scheduled_stop_times s
    WHERE s.trip_id = a.trip_id AND s.stop_id = a.stop_id
    ORDER BY s.stop_sequence LIMIT 1
  ) st ON true
  CROSS JOIN LATERAL (
    SELECT coalesce(
      t.service_date,
      (SELECT sib.service_date FROM scheduled_trips sib WHERE sib.trip_id LIKE m[1] || '%' LIMIT 1),
      ((p_observed_at - interval '4 hours') AT TIME ZONE 'Europe/Madrid')::date
    ) AS service_date
  ) d
  WHERE m IS NOT NULL
  ORDER BY a.trip_id, a.stop_id, (a.source = 'observed') DESC
  ON CONFLICT (trip_id, stop_id) DO UPDATE SET
    service_date = excluded.service_date,
    stop_sequence = excluded.stop_sequence,
    scheduled_arrival = excluded.scheduled_arrival,
    delay_s = excluded.delay_s,
    source = excluded.source;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION collector.write_arrivals(timestamptz) FROM PUBLIC;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION collector.process_response(
  p_status integer,
  p_body text,
  p_observed_at timestamptz,
  p_response_id bigint DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_feed jsonb;
  v_feed_ts bigint;
  v_trips integer;
  v_last_ok bigint;
  v_observations integer := 0;
  v_arrivals integer := 0;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('eldelas.collector'));

  IF p_response_id IS NOT NULL
     AND EXISTS (SELECT 1 FROM collector_runs WHERE response_id = p_response_id) THEN
    RETURN jsonb_build_object('outcome', 'duplicate', 'trips', 0, 'changes', 0);
  END IF;

  IF p_status IS DISTINCT FROM 200 THEN
    INSERT INTO collector_runs (started_at, outcome, trips, changes, error, response_id)
    VALUES (p_observed_at, 'error', 0, 0, 'HTTP ' || coalesce(p_status::text, 'none'), p_response_id);
    RETURN jsonb_build_object('outcome', 'error', 'trips', 0, 'changes', 0);
  END IF;

  BEGIN
    v_feed := p_body::jsonb;
    v_feed_ts := (v_feed -> 'header' ->> 'timestamp')::bigint;
    IF jsonb_typeof(coalesce(v_feed -> 'entity', '[]'::jsonb)) <> 'array' THEN
      v_feed_ts := NULL;
    END IF;
  EXCEPTION WHEN others THEN
    v_feed_ts := NULL;
  END;

  IF v_feed_ts IS NULL THEN
    INSERT INTO collector_runs (started_at, outcome, trips, changes, error, response_id)
    VALUES (p_observed_at, 'error', 0, 0, 'Invalid feed: ' || left(coalesce(p_body, ''), 120), p_response_id);
    RETURN jsonb_build_object('outcome', 'error', 'trips', 0, 'changes', 0);
  END IF;

  BEGIN
    DROP TABLE IF EXISTS pg_temp.feed_trips, pg_temp.prev_state, pg_temp.moves,
      pg_temp.finished, pg_temp.arrivals;

    CREATE TEMP TABLE feed_trips ON COMMIT DROP AS
    SELECT DISTINCT ON (trip_id) trip_id, next_stop_id, delay_s, status
    FROM (
      SELECT
        btrim(e -> 'tripUpdate' -> 'trip' ->> 'tripId') AS trip_id,
        nullif(btrim(e -> 'tripUpdate' -> 'stopTimeUpdate' -> 0 ->> 'stopId'), '') AS next_stop_id,
        coalesce(
          collector.json_int(e -> 'tripUpdate' -> 'delay'),
          collector.json_int(e -> 'tripUpdate' -> 'stopTimeUpdate' -> 0 -> 'arrival' -> 'delay')
        ) AS delay_s,
        CASE e -> 'tripUpdate' -> 'trip' ->> 'scheduleRelationship'
          WHEN 'CANCELED' THEN 'CANCELED'
          WHEN 'DELETED' THEN 'CANCELED'
          WHEN 'ADDED' THEN 'ADDED'
          ELSE 'SCHEDULED'
        END AS status
      FROM jsonb_array_elements(coalesce(v_feed -> 'entity', '[]'::jsonb)) AS e
      WHERE jsonb_typeof(e) = 'object' AND e ? 'tripUpdate'
    ) parsed
    WHERE trip_id LIKE '51%'
    ORDER BY trip_id;

    SELECT count(*) INTO v_trips FROM feed_trips;
    SELECT feed_timestamp INTO v_last_ok
    FROM collector_runs WHERE outcome = 'ok' ORDER BY id DESC LIMIT 1;

    IF v_trips = 0 OR v_feed_ts <= v_last_ok THEN
      INSERT INTO collector_runs (started_at, outcome, trips, changes, feed_timestamp, response_id)
      VALUES (p_observed_at, 'stale', v_trips, 0, v_feed_ts, p_response_id);
      RETURN jsonb_build_object('outcome', 'stale', 'trips', v_trips, 'changes', 0);
    END IF;

    CREATE TEMP TABLE prev_state ON COMMIT DROP AS SELECT * FROM trip_state;

    INSERT INTO rt_observations (observed_at, trip_id, next_stop_id, delay_s, status)
    SELECT p_observed_at, f.trip_id, f.next_stop_id, f.delay_s, f.status
    FROM feed_trips f
    LEFT JOIN prev_state p USING (trip_id)
    WHERE p.trip_id IS NULL
       OR p.next_stop_id IS DISTINCT FROM f.next_stop_id
       OR p.delay_s IS DISTINCT FROM f.delay_s
       OR p.status IS DISTINCT FROM f.status;
    GET DIAGNOSTICS v_observations = ROW_COUNT;

    CREATE TEMP TABLE moves ON COMMIT DROP AS
    SELECT
      p.trip_id,
      p.next_stop_id AS from_stop,
      p.delay_s,
      (SELECT min(stop_sequence) FROM scheduled_stop_times s
        WHERE s.trip_id = p.trip_id AND s.stop_id = p.next_stop_id) AS from_seq,
      (SELECT min(stop_sequence) FROM scheduled_stop_times s
        WHERE s.trip_id = p.trip_id AND s.stop_id = f.next_stop_id) AS to_seq
    FROM feed_trips f
    JOIN prev_state p USING (trip_id)
    WHERE f.next_stop_id IS NOT NULL
      AND p.next_stop_id IS NOT NULL
      AND p.delay_s IS NOT NULL
      AND p.next_stop_id <> f.next_stop_id;

    CREATE TEMP TABLE finished ON COMMIT DROP AS
    SELECT p.*
    FROM prev_state p
    WHERE NOT EXISTS (SELECT 1 FROM feed_trips f WHERE f.trip_id = p.trip_id)
      AND p_observed_at - p.last_seen >= interval '180 seconds';

    CREATE TEMP TABLE arrivals ON COMMIT DROP AS
    SELECT trip_id, from_stop AS stop_id, delay_s, 'observed'::text AS source
    FROM moves
    WHERE NOT (from_seq IS NOT NULL AND to_seq IS NOT NULL AND to_seq <= from_seq)
    UNION ALL
    SELECT m.trip_id, s.stop_id, m.delay_s, 'inferred'
    FROM moves m
    JOIN scheduled_stop_times s
      ON s.trip_id = m.trip_id AND s.stop_sequence > m.from_seq AND s.stop_sequence < m.to_seq
    WHERE m.from_seq IS NOT NULL AND m.to_seq IS NOT NULL
    UNION ALL
    SELECT trip_id, next_stop_id, delay_s, 'observed'
    FROM finished
    WHERE status <> 'CANCELED' AND next_stop_id IS NOT NULL AND delay_s IS NOT NULL;

    v_arrivals := collector.write_arrivals(p_observed_at);


    INSERT INTO trip_state (trip_id, next_stop_id, delay_s, status, last_seen)
    SELECT trip_id, next_stop_id, delay_s, status, p_observed_at FROM feed_trips
    ON CONFLICT (trip_id) DO UPDATE SET
      next_stop_id = excluded.next_stop_id,
      delay_s = excluded.delay_s,
      status = excluded.status,
      last_seen = excluded.last_seen;

    DELETE FROM trip_state WHERE trip_id IN (SELECT trip_id FROM finished);

    INSERT INTO collector_runs (started_at, outcome, trips, changes, feed_timestamp, response_id)
    VALUES (p_observed_at, 'ok', v_trips, v_observations + v_arrivals, v_feed_ts, p_response_id);

    RETURN jsonb_build_object('outcome', 'ok', 'trips', v_trips, 'changes', v_observations + v_arrivals);
  EXCEPTION WHEN others THEN
    INSERT INTO collector_runs (started_at, outcome, trips, changes, feed_timestamp, error, response_id)
    VALUES (p_observed_at, 'error', 0, 0, v_feed_ts, 'Processing failed: ' || SQLERRM, p_response_id);
    RETURN jsonb_build_object('outcome', 'error', 'trips', 0, 'changes', 0);
  END;
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION collector.finalize_idle(p_now timestamptz, p_idle_seconds integer)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_finished integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('eldelas.collector'));
  DROP TABLE IF EXISTS pg_temp.finished, pg_temp.arrivals;

  CREATE TEMP TABLE finished ON COMMIT DROP AS
  SELECT * FROM trip_state
  WHERE p_now - last_seen >= p_idle_seconds * interval '1 second';
  GET DIAGNOSTICS v_finished = ROW_COUNT;

  CREATE TEMP TABLE arrivals ON COMMIT DROP AS
  SELECT trip_id, next_stop_id AS stop_id, delay_s, 'observed'::text AS source
  FROM finished
  WHERE status <> 'CANCELED' AND next_stop_id IS NOT NULL AND delay_s IS NOT NULL;

  PERFORM collector.write_arrivals(p_now);
  DELETE FROM trip_state WHERE trip_id IN (SELECT trip_id FROM finished);
  RETURN v_finished;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION collector.finalize_idle(timestamptz, integer) FROM PUBLIC;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION collector.health(p_now timestamptz) RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  WITH last_run AS (
    SELECT started_at, outcome, trips FROM collector_runs ORDER BY id DESC LIMIT 1
  ),
  last_ok AS (
    SELECT max(started_at) AS started_at FROM collector_runs WHERE outcome = 'ok'
  ),
  ages AS (
    SELECT
      extract(epoch FROM p_now - (SELECT started_at FROM last_ok))::integer AS ok_age,
      extract(epoch FROM p_now - (SELECT started_at FROM last_run))::integer AS run_age,
      (SELECT outcome = 'stale' AND trips = 0 FROM last_run) AS quiet_night
  )
  SELECT jsonb_build_object(
    'healthy', coalesce(run_age < 300 AND (ok_age < 300 OR quiet_night), false),
    'lastOkAgeS', ok_age,
    'lastRunAgeS', run_age
  )
  FROM ages
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION collector.health(timestamptz) FROM PUBLIC;
--> statement-breakpoint
ALTER TABLE stations ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE routes ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE scheduled_trips ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE scheduled_stop_times ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE trip_state ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE rt_observations ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE stop_arrivals ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE daily_train_summary ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE collector_runs ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'postgres') THEN
    REVOKE SELECT ON collector_runs FROM postgres;
    GRANT EXECUTE ON FUNCTION collector.health(timestamptz) TO postgres;
  END IF;
END
$$;
