CREATE TABLE stations (
  id             text PRIMARY KEY,                       -- 'pc-01', 'ps5-1'
  kind           text NOT NULL CHECK (kind IN ('pc', 'console')),
  cents_per_hour integer NOT NULL CHECK (cents_per_hour > 0),
  token_hash     text UNIQUE,                            -- what the agent on the machine proves itself with; consoles have none
  last_seen      timestamptz
);

CREATE TABLE sessions (
  id             integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  station_id     text NOT NULL REFERENCES stations,
  player         text NOT NULL,
  cents_per_hour integer NOT NULL,                       -- copied at the start, so a price change never touches an open session
  started_at     timestamptz NOT NULL,
  ends_at        timestamptz NOT NULL CHECK (ends_at > started_at),
  ended_at       timestamptz,
  total_cents    integer
);

-- Two people at two counters can press "start" at the same moment. The database, not the code, makes sure one of them loses.
CREATE UNIQUE INDEX one_open_session_per_station ON sessions (station_id) WHERE ended_at IS NULL;
CREATE INDEX open_sessions_by_end ON sessions (ends_at) WHERE ended_at IS NULL;
