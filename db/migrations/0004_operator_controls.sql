ALTER TABLE matches ADD COLUMN paused BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE operator_actions (
    id BIGSERIAL PRIMARY KEY,
    match_id BIGINT NOT NULL REFERENCES matches(id),
    action TEXT NOT NULL CHECK (action IN ('pause', 'resume')),
    tick_no BIGINT NOT NULL CHECK (tick_no >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX operator_actions_recent ON operator_actions (id DESC);
