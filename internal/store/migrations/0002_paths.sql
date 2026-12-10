-- Every packet copy that carried a message is linked to it.
CREATE INDEX packets_message ON packets(message_id) WHERE message_id IS NOT NULL;

-- All paths of a message imported from another application (JSON).
ALTER TABLE messages ADD COLUMN imported_paths TEXT NOT NULL DEFAULT '';

-- Signal readings of relayed adverts were credited to the original sender;
-- they belong to the last repeater. Drop all not known to be direct; they
-- fill in again as nodes are heard.
UPDATE contacts SET last_snr = NULL, last_rssi = NULL WHERE COALESCE(last_hops, -1) != 0;
-- -1 was stored for "unknown".
UPDATE contacts SET last_hops = NULL WHERE last_hops < 0;
