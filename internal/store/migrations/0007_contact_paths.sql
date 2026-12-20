-- The route HopLight uses to reach each contact, over time. A row is the
-- stored out path while it stayed the same: it is added when contacts.out_path
-- changes and its last_seen moves each time the same path is read again.
-- path_len is as the radio stores it (hop count in the low 6 bits, hash size
-- minus 1 above), -1 for no stored route (flood). heard_hops is the hop count
-- of the latest packet heard from the node while this row was current and
-- heard_count how many packets said so. No foreign key: the history outlives a
-- contact row that retention prunes.
CREATE TABLE contact_paths (
  id          INTEGER PRIMARY KEY,
  public_key  TEXT    NOT NULL,
  path_len    INTEGER NOT NULL,
  path        TEXT    NOT NULL,
  first_seen  INTEGER NOT NULL,
  last_seen   INTEGER NOT NULL,
  heard_hops  INTEGER,
  heard_count INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX contact_paths_key_first ON contact_paths(public_key, first_seen);
