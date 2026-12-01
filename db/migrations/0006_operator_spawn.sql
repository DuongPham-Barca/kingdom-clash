ALTER TABLE operator_actions
    DROP CONSTRAINT operator_actions_action_check,
    ADD COLUMN request_id TEXT UNIQUE,
    ADD COLUMN payload_json JSONB,
    ADD CONSTRAINT operator_actions_payload_check CHECK (
        (action IN ('pause', 'resume') AND request_id IS NULL AND payload_json IS NULL)
        OR (action = 'spawn' AND request_id IS NOT NULL AND payload_json IS NOT NULL)
    );

ALTER TABLE match_commands
    ALTER COLUMN source_event_id DROP NOT NULL,
    ADD COLUMN operator_action_id BIGINT REFERENCES operator_actions(id),
    ADD CONSTRAINT match_commands_one_source CHECK (num_nonnulls(source_event_id, operator_action_id) = 1),
    ADD UNIQUE (operator_action_id, action_no);
