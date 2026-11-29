-- Replay must use the exact rules used when this round began.
ALTER TABLE matches ADD COLUMN rules_json JSONB NOT NULL
    DEFAULT '{"base_hp":1000,"max_ticks":1800,"wave_every_ticks":80,"max_units_per_team":150}'::jsonb;
