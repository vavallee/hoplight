-- Operator-recorded events on a node's timeline ("antenna moved", "power
-- changed"), shown against its charts. No foreign key to contacts: a marker
-- outlives the contact row when retention prunes an unseen node.
CREATE TABLE node_markers (
  id         INTEGER PRIMARY KEY,
  public_key TEXT    NOT NULL,
  at         INTEGER NOT NULL, -- when the event happened, ms since epoch
  kind       TEXT    NOT NULL,
  label      TEXT    NOT NULL,
  note       TEXT    NOT NULL DEFAULT '',
  readings   TEXT,             -- JSON object snapshot, NULL when none
  created_by INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX node_markers_key_at ON node_markers(public_key, at);
