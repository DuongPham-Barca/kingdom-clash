-- Existing rounds were created with the v1 demo semantics.
UPDATE matches
SET rules_json = rules_json || '{"version":1}'::jsonb
WHERE NOT rules_json ? 'version';
