-- audit.ensure_partitions creates partitions of audit.events, which takes ACCESS EXCLUSIVE on it. Two guards:
-- * lock_timeout 3s, as a function setting (restored when the function returns, never leaks into the
--   caller's transaction): if a long transaction holds audit.events, give up and let the next run (worker
--   start or the monthly cron) try again, instead of queueing every audited write behind the wait.
-- * an advisory lock, tried without waiting: when two workers start together, the second one returns 0 at
--   once (the first is already creating the partitions) instead of waiting or failing on the timeout.
-- Same body as before otherwise. Only replaces the function: no table is touched.
CREATE OR REPLACE FUNCTION audit.ensure_partitions(p_months_ahead int) RETURNS int
LANGUAGE plpgsql
SET lock_timeout = '3s'
AS $$
DECLARE
  month_start timestamp;
  range_start timestamptz;
  range_end timestamptz;
  part text;
  created int := 0;
BEGIN
  IF NOT pg_try_advisory_xact_lock(hashtext('audit.ensure_partitions')) THEN
    RETURN 0;
  END IF;

  FOR i IN 0..p_months_ahead LOOP
    month_start := date_trunc('month', now() AT TIME ZONE 'UTC') + make_interval(months => i);
    range_start := month_start AT TIME ZONE 'UTC';
    range_end := (month_start + interval '1 month') AT TIME ZONE 'UTC';
    part := 'events_' || to_char(month_start, 'YYYY_MM');

    CONTINUE WHEN to_regclass('audit.' || part) IS NOT NULL;

    IF EXISTS (SELECT 1 FROM audit.events_default WHERE created_at >= range_start AND created_at < range_end) THEN
      RAISE WARNING 'audit partition % blocked by rows in events_default', part;
      CONTINUE;
    END IF;

    EXECUTE format('CREATE TABLE audit.%I PARTITION OF audit.events FOR VALUES FROM (%L) TO (%L)',
                   part, range_start, range_end);
    EXECUTE format('CREATE TRIGGER events_no_truncate BEFORE TRUNCATE ON audit.%I '
                   'FOR EACH STATEMENT EXECUTE FUNCTION audit.deny_change()', part);
    created := created + 1;
  END LOOP;
  RETURN created;
END
$$;
