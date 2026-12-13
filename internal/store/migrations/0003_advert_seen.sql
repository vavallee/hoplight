-- When the last advert that changed a contact arrived. Recovering a node whose
-- clock went back depends on how long its adverts have been absent, which
-- last_seen no longer says once replies and traces move it.
ALTER TABLE contacts ADD COLUMN advert_seen INTEGER NOT NULL DEFAULT 0;
UPDATE contacts SET advert_seen = last_seen;
