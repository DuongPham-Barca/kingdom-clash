-- One authoritative server and one active match at a time.
CREATE TABLE matches (
    id BIGSERIAL PRIMARY KEY,
    round_no BIGINT NOT NULL UNIQUE CHECK (round_no > 0),
    status TEXT NOT NULL CHECK (status IN ('active', 'finished')),
    tick_no BIGINT NOT NULL DEFAULT 0 CHECK (tick_no >= 0),
    red_base_hp INTEGER NOT NULL DEFAULT 1000 CHECK (red_base_hp >= 0),
    blue_base_hp INTEGER NOT NULL DEFAULT 1000 CHECK (blue_base_hp >= 0),
    winner TEXT CHECK (winner IN ('red', 'blue', 'draw')),
    started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    ended_at TIMESTAMPTZ
);
CREATE UNIQUE INDEX matches_only_one_active ON matches ((true)) WHERE status = 'active';

CREATE TABLE ingested_events (
    id BIGSERIAL PRIMARY KEY,
    match_id BIGINT NOT NULL REFERENCES matches(id),
    source TEXT NOT NULL,
    source_event_key TEXT NOT NULL,
    actor_key TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('comment', 'gift')),
    payload_json JSONB NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('accepted', 'ignored')),
    reason TEXT NOT NULL,
    tick_no BIGINT NOT NULL CHECK (tick_no >= 0),
    received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (source, source_event_key)
);
CREATE INDEX ingested_events_match_received ON ingested_events (match_id, received_at);

-- A team selection is also an action, so it can be recovered before later gifts.
CREATE TABLE match_commands (
    id BIGSERIAL PRIMARY KEY,
    match_id BIGINT NOT NULL REFERENCES matches(id),
    source_event_id BIGINT NOT NULL REFERENCES ingested_events(id),
    tick_no BIGINT NOT NULL CHECK (tick_no >= 0),
    action_no INTEGER NOT NULL CHECK (action_no >= 0),
    payload_json JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (source_event_id, action_no)
);
CREATE INDEX match_commands_replay ON match_commands (match_id, tick_no, id);
