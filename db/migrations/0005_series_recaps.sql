CREATE TABLE game_series (
    id BIGSERIAL PRIMARY KEY,
    started_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE matches
    ADD COLUMN series_id BIGINT REFERENCES game_series(id),
    ADD COLUMN series_slot INTEGER,
    ADD COLUMN series_attempt INTEGER,
    ADD COLUMN previous_match_id BIGINT UNIQUE REFERENCES matches(id),
    ADD COLUMN recap_json JSONB,
    ADD COLUMN next_round_at_ms BIGINT,
    ADD COLUMN recap_remaining_ms BIGINT,
    ADD UNIQUE (series_id, series_slot, series_attempt),
    ADD CHECK (
        (series_id IS NULL AND series_slot IS NULL AND series_attempt IS NULL)
        OR (series_id IS NOT NULL AND series_slot IS NOT NULL AND series_slot BETWEEN 1 AND 3
            AND series_attempt IS NOT NULL AND series_attempt >= 1)
    ),
    ADD CHECK (
        (recap_json IS NULL AND next_round_at_ms IS NULL AND recap_remaining_ms IS NULL)
        OR (recap_json IS NOT NULL AND series_id IS NOT NULL AND status = 'finished'
            AND ((next_round_at_ms IS NOT NULL) <> (recap_remaining_ms IS NOT NULL))
            AND (next_round_at_ms IS NULL OR next_round_at_ms >= 0)
            AND (recap_remaining_ms IS NULL OR recap_remaining_ms >= 0))
    );

CREATE UNIQUE INDEX matches_one_decisive_result_per_slot
    ON matches (series_id, series_slot)
    WHERE recap_json IS NOT NULL AND winner IN ('red', 'blue');
