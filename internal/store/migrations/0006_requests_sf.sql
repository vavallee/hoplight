-- Every request HopLight sends to a node and whether it was answered, so that
-- reachability can count unanswered attempts and treat any answer as a reply.
-- kind is one of: login status telemetry neighbours acl owner cli trace path.
-- at is when the request was sent, ms since epoch. No foreign key to contacts:
-- the history outlives a contact row that retention prunes.
CREATE TABLE node_requests (
  id         INTEGER PRIMARY KEY,
  public_key TEXT    NOT NULL,
  kind       TEXT    NOT NULL,
  at         INTEGER NOT NULL,
  answered   INTEGER NOT NULL,
  user_id    INTEGER
);
CREATE INDEX node_requests_key_at ON node_requests(public_key, at);

-- The radio's spreading factor when a trace or neighbour snapshot was recorded,
-- so a margin computed later uses the factor in force then. NULL on rows
-- written before this migration, and when the radio's settings were not known.
ALTER TABLE traces ADD COLUMN sf INTEGER;
ALTER TABLE neighbors ADD COLUMN sf INTEGER;
