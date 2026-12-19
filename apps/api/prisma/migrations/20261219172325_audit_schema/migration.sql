-- Audit trail: who did what, kept forever and never changed.
-- Lives in its own schema, outside what Prisma manages (partitioning, triggers and functions Prisma doesn't
-- model). Written only through audit.append and read only by src/modules/audit.
-- Spec: docs/superpowers/specs/2026-12-19-prova-e-auditoria-design.md (Parte 2).
-- Every statement can run again without error: `migrate reset` only drops the public schema.

CREATE SCHEMA IF NOT EXISTS audit;

CREATE TABLE IF NOT EXISTS audit.events (
  id              uuid        NOT NULL,
  -- One hash chain per office (organizationId); '_system' for events without an office.
  chain_key       text        NOT NULL,
  organization_id text,
  seq             bigint      NOT NULL,
  -- Database time, never the app's.
  created_at      timestamptz NOT NULL,
  actor_type      text        NOT NULL,
  actor_id        text,
  actor_name      text,
  actor_role      text,
  ip              text,
  user_agent      text,
  action          text        NOT NULL,
  entity_type     text        NOT NULL,
  entity_id       text        NOT NULL,
  client_id       text,
  summary         text        NOT NULL,
  reason          text,
  changes         jsonb,
  snapshot        jsonb,
  prev_hash       bytea       NOT NULL,
  hash            bytea       NOT NULL,
  PRIMARY KEY (created_at, id)
) PARTITION BY RANGE (created_at);

-- Not unique across partitions on its own: the chain_heads row lock is what keeps seq unique, and
-- verify_chain catches a gap or a duplicate.
CREATE UNIQUE INDEX IF NOT EXISTS events_chain_seq_idx ON audit.events (chain_key, seq, created_at);
CREATE INDEX IF NOT EXISTS events_org_created_idx ON audit.events (organization_id, created_at);
CREATE INDEX IF NOT EXISTS events_org_client_idx ON audit.events (organization_id, client_id, created_at);
CREATE INDEX IF NOT EXISTS events_org_actor_idx ON audit.events (organization_id, actor_id, created_at);
CREATE INDEX IF NOT EXISTS events_org_action_idx ON audit.events (organization_id, action, created_at);

CREATE TABLE IF NOT EXISTS audit.events_default PARTITION OF audit.events DEFAULT;

-- The tip of each chain. Its row is the chain's lock: audit.append takes it FOR UPDATE.
CREATE TABLE IF NOT EXISTS audit.chain_heads (
  chain_key text   PRIMARY KEY,
  seq       bigint NOT NULL,
  hash      bytea  NOT NULL
);

-- ── Immutability ──────────────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION audit.deny_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit.% is append-only', TG_TABLE_NAME;
END
$$;

-- A chain head only ever moves forward by one, through audit.append.
CREATE OR REPLACE FUNCTION audit.guard_chain_head() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.chain_key <> OLD.chain_key OR NEW.seq <> OLD.seq + 1 THEN
    RAISE EXCEPTION 'audit.chain_heads is append-only';
  END IF;
  RETURN NEW;
END
$$;

-- Row trigger on the parent: Postgres clones it onto every partition, present and future.
DROP TRIGGER IF EXISTS events_no_change ON audit.events;
CREATE TRIGGER events_no_change BEFORE UPDATE OR DELETE ON audit.events
  FOR EACH ROW EXECUTE FUNCTION audit.deny_change();

-- TRUNCATE triggers are per table: each partition gets its own (ensure_partitions does it for new ones).
DROP TRIGGER IF EXISTS events_no_truncate ON audit.events_default;
CREATE TRIGGER events_no_truncate BEFORE TRUNCATE ON audit.events_default
  FOR EACH STATEMENT EXECUTE FUNCTION audit.deny_change();

DROP TRIGGER IF EXISTS chain_heads_no_delete ON audit.chain_heads;
CREATE TRIGGER chain_heads_no_delete BEFORE DELETE ON audit.chain_heads
  FOR EACH ROW EXECUTE FUNCTION audit.deny_change();
DROP TRIGGER IF EXISTS chain_heads_forward_only ON audit.chain_heads;
CREATE TRIGGER chain_heads_forward_only BEFORE UPDATE ON audit.chain_heads
  FOR EACH ROW EXECUTE FUNCTION audit.guard_chain_head();
DROP TRIGGER IF EXISTS chain_heads_no_truncate ON audit.chain_heads;
CREATE TRIGGER chain_heads_no_truncate BEFORE TRUNCATE ON audit.chain_heads
  FOR EACH STATEMENT EXECUTE FUNCTION audit.deny_change();

-- ── Hash chain ────────────────────────────────────────────────────────────────────────────────────

-- hash = sha256(prev_hash || canonical content). The content is every column but prev_hash and hash,
-- as stored: jsonb already normalized by Postgres, created_at in UTC with microseconds.
CREATE OR REPLACE FUNCTION audit.event_digest(p_prev bytea, e audit.events) RETURNS bytea
LANGUAGE sql IMMUTABLE AS $$
  SELECT sha256(p_prev || convert_to(jsonb_build_array(
    e.id::text, e.chain_key, e.organization_id, e.seq,
    to_char(e.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
    e.actor_type, e.actor_id, e.actor_name, e.actor_role, e.ip, e.user_agent,
    e.action, e.entity_type, e.entity_id, e.client_id, e.summary, e.reason, e.changes, e.snapshot
  )::text, 'UTF8'))
$$;

-- The only way in. Called by the app as the last statement of the action's transaction.
CREATE OR REPLACE FUNCTION audit.append(
  p_chain_key text, p_organization_id text,
  p_actor_type text, p_actor_id text, p_actor_name text, p_actor_role text, p_ip text, p_user_agent text,
  p_action text, p_entity_type text, p_entity_id text, p_client_id text,
  p_summary text, p_reason text, p_changes jsonb, p_snapshot jsonb
) RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE
  head audit.chain_heads%ROWTYPE;
  e audit.events%ROWTYPE;
BEGIN
  -- Busy chain: fail the whole action after 5s instead of queueing forever (the app answers 503).
  PERFORM set_config('lock_timeout', '5s', true);

  INSERT INTO audit.chain_heads (chain_key, seq, hash) VALUES (p_chain_key, 0, '\x'::bytea)
    ON CONFLICT (chain_key) DO NOTHING;
  SELECT * INTO head FROM audit.chain_heads WHERE chain_key = p_chain_key FOR UPDATE;

  e.id := gen_random_uuid();
  e.chain_key := p_chain_key;
  e.organization_id := p_organization_id;
  e.seq := head.seq + 1;
  e.created_at := clock_timestamp();
  e.actor_type := p_actor_type;
  e.actor_id := p_actor_id;
  e.actor_name := p_actor_name;
  e.actor_role := p_actor_role;
  e.ip := p_ip;
  e.user_agent := p_user_agent;
  e.action := p_action;
  e.entity_type := p_entity_type;
  e.entity_id := p_entity_id;
  e.client_id := p_client_id;
  e.summary := p_summary;
  e.reason := p_reason;
  e.changes := p_changes;
  e.snapshot := p_snapshot;
  e.prev_hash := head.hash;
  e.hash := audit.event_digest(e.prev_hash, e);

  INSERT INTO audit.events SELECT (e).*;
  UPDATE audit.chain_heads SET seq = e.seq, hash = e.hash WHERE chain_key = p_chain_key;
  RETURN e.seq;
END
$$;

-- Walks a chain by seq. Points at the first wrong hash or gap; then checks the tail against chain_heads,
-- which catches rows removed from the end.
CREATE OR REPLACE FUNCTION audit.verify_chain(p_chain_key text)
RETURNS TABLE (ok boolean, broken_seq bigint) LANGUAGE plpgsql STABLE AS $$
DECLARE
  e audit.events%ROWTYPE;
  head audit.chain_heads%ROWTYPE;
  expected bigint := 1;
  prev bytea := '\x'::bytea;
BEGIN
  FOR e IN SELECT * FROM audit.events WHERE chain_key = p_chain_key ORDER BY seq, created_at LOOP
    IF e.seq <> expected OR e.prev_hash <> prev OR audit.event_digest(prev, e) <> e.hash THEN
      ok := false;
      broken_seq := expected;
      RETURN NEXT;
      RETURN;
    END IF;
    prev := e.hash;
    expected := expected + 1;
  END LOOP;

  SELECT * INTO head FROM audit.chain_heads WHERE chain_key = p_chain_key;
  IF FOUND AND (head.seq <> expected - 1 OR head.hash <> prev) THEN
    ok := false;
    broken_seq := expected;
    RETURN NEXT;
    RETURN;
  END IF;

  ok := true;
  broken_seq := NULL;
  RETURN NEXT;
END
$$;

-- ── Monthly partitions ────────────────────────────────────────────────────────────────────────────

-- Creates the missing partitions from this month (UTC) to p_months_ahead months ahead, each with its
-- TRUNCATE guard. Returns how many it created. A month whose rows already fell into events_default is
-- skipped with a warning (Postgres would refuse it) — someone has to look at it.
CREATE OR REPLACE FUNCTION audit.ensure_partitions(p_months_ahead int) RETURNS int
LANGUAGE plpgsql AS $$
DECLARE
  month_start timestamp;
  range_start timestamptz;
  range_end timestamptz;
  part text;
  created int := 0;
BEGIN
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

SELECT audit.ensure_partitions(3);
