-- What a trace was aimed at and how it was routed. target is the key or hash
-- prefix of the node the trace was meant to measure; route is 'direct' (no
-- relay before the repeater), 'remote' (through the relays in via, comma
-- separated hashes in the trace's hash size) or 'unknown'. Rows written before
-- this migration keep 'unknown' and an empty target.
ALTER TABLE traces ADD COLUMN target TEXT NOT NULL DEFAULT '';
ALTER TABLE traces ADD COLUMN route TEXT NOT NULL DEFAULT 'unknown';
ALTER TABLE traces ADD COLUMN via TEXT NOT NULL DEFAULT '';
