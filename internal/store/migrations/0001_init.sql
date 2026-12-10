-- Identity and access ------------------------------------------------------

CREATE TABLE users (
    id            INTEGER PRIMARY KEY,
    username      TEXT NOT NULL UNIQUE,
    email         TEXT NOT NULL DEFAULT '',
    display_name  TEXT NOT NULL DEFAULT '',
    -- 'local', 'oidc' or 'proxy'
    source        TEXT NOT NULL,
    -- OIDC issuer + subject; empty for local/proxy
    oidc_issuer   TEXT NOT NULL DEFAULT '',
    oidc_subject  TEXT NOT NULL DEFAULT '',
    password_hash TEXT NOT NULL DEFAULT '',
    role          TEXT NOT NULL CHECK (role IN ('admin','operator','viewer')),
    disabled      INTEGER NOT NULL DEFAULT 0,
    created_at    INTEGER NOT NULL,
    last_login_at INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX users_oidc ON users(oidc_issuer, oidc_subject) WHERE oidc_subject != '';

CREATE TABLE sessions (
    -- sha256 of the opaque session token; the token itself is never stored
    id_hash      TEXT PRIMARY KEY,
    user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    csrf_token   TEXT NOT NULL,
    created_at   INTEGER NOT NULL,
    expires_at   INTEGER NOT NULL,
    last_seen_at INTEGER NOT NULL,
    ip           TEXT NOT NULL DEFAULT '',
    user_agent   TEXT NOT NULL DEFAULT ''
);
CREATE INDEX sessions_user ON sessions(user_id);

CREATE TABLE api_tokens (
    id           INTEGER PRIMARY KEY,
    user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name         TEXT NOT NULL,
    -- first 8 chars after the hl_ prefix, shown in the UI to identify a token
    prefix       TEXT NOT NULL,
    hash         TEXT NOT NULL UNIQUE,
    scopes       TEXT NOT NULL, -- space-separated
    created_at   INTEGER NOT NULL,
    expires_at   INTEGER NOT NULL DEFAULT 0,
    last_used_at INTEGER NOT NULL DEFAULT 0,
    revoked_at   INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE audit_log (
    id        INTEGER PRIMARY KEY,
    ts        INTEGER NOT NULL,
    user_id   INTEGER,
    actor     TEXT NOT NULL,
    action    TEXT NOT NULL,
    target    TEXT NOT NULL DEFAULT '',
    detail    TEXT NOT NULL DEFAULT '{}',
    ip        TEXT NOT NULL DEFAULT '',
    outcome   TEXT NOT NULL DEFAULT 'ok'
);
CREATE INDEX audit_ts ON audit_log(ts);

CREATE TABLE settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

-- Mesh state ----------------------------------------------------------------

CREATE TABLE contacts (
    public_key     TEXT PRIMARY KEY, -- 64 hex chars
    name           TEXT NOT NULL DEFAULT '',
    type           INTEGER NOT NULL DEFAULT 0,
    flags          INTEGER NOT NULL DEFAULT 0,
    out_path_len   INTEGER NOT NULL DEFAULT -1,
    out_path       TEXT NOT NULL DEFAULT '',
    last_advert    INTEGER NOT NULL DEFAULT 0,
    lat            REAL,
    lon            REAL,
    lastmod        INTEGER NOT NULL DEFAULT 0,
    first_seen     INTEGER NOT NULL,
    last_seen      INTEGER NOT NULL DEFAULT 0,
    on_radio       INTEGER NOT NULL DEFAULT 0,
    favorite       INTEGER NOT NULL DEFAULT 0,
    blocked        INTEGER NOT NULL DEFAULT 0,
    notes          TEXT NOT NULL DEFAULT '',
    -- last observed link metrics, from the most recent packet heard from it
    last_snr       REAL,
    last_rssi      INTEGER,
    last_hops      INTEGER,
    -- encrypted (secretbox) repeater/room admin password, optional
    admin_secret   BLOB
);
CREATE INDEX contacts_type ON contacts(type);
CREATE INDEX contacts_last_seen ON contacts(last_seen);

CREATE TABLE channels (
    id          INTEGER PRIMARY KEY,
    name        TEXT NOT NULL,
    secret      BLOB NOT NULL UNIQUE, -- 16 bytes, encrypted at rest
    hash        INTEGER NOT NULL,     -- 1-byte channel hash
    radio_index INTEGER,              -- slot on the radio, NULL if not loaded
    muted       INTEGER NOT NULL DEFAULT 0,
    flood_scope TEXT NOT NULL DEFAULT '',
    created_at  INTEGER NOT NULL
);
CREATE INDEX channels_hash ON channels(hash);

CREATE TABLE messages (
    id               INTEGER PRIMARY KEY,
    kind             TEXT NOT NULL CHECK (kind IN ('dm','channel')),
    -- dm: contact public key (or prefix if unknown); channel: channels.id
    conversation     TEXT NOT NULL,
    direction        TEXT NOT NULL CHECK (direction IN ('in','out')),
    sender_key       TEXT NOT NULL DEFAULT '',
    sender_name      TEXT NOT NULL DEFAULT '',
    text             TEXT NOT NULL,
    txt_type         INTEGER NOT NULL DEFAULT 0,
    sender_timestamp INTEGER NOT NULL DEFAULT 0,
    received_at      INTEGER NOT NULL,
    snr              REAL,
    rssi             INTEGER,
    path_len         INTEGER,
    path             TEXT NOT NULL DEFAULT '',
    status           TEXT NOT NULL DEFAULT 'received',
    ack_crc          INTEGER,
    attempt          INTEGER NOT NULL DEFAULT 0,
    sent_by_user_id  INTEGER,
    dedupe_key       TEXT NOT NULL UNIQUE,
    heard_count      INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX messages_conv ON messages(kind, conversation, received_at);
CREATE INDEX messages_ack ON messages(ack_crc) WHERE ack_crc IS NOT NULL;

CREATE TABLE read_state (
    user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    conversation TEXT NOT NULL, -- 'dm:<key>' or 'ch:<id>'
    last_read_id INTEGER NOT NULL,
    PRIMARY KEY (user_id, conversation)
);

CREATE TABLE packets (
    id           INTEGER PRIMARY KEY,
    received_at  INTEGER NOT NULL, -- unix ms
    snr          REAL,
    rssi         INTEGER,
    raw          BLOB NOT NULL,
    hash         TEXT NOT NULL,    -- de-duplication hash (hex)
    route_type   INTEGER NOT NULL,
    payload_type INTEGER NOT NULL,
    path_len     INTEGER NOT NULL,
    path         TEXT NOT NULL DEFAULT '',
    src_hash     TEXT NOT NULL DEFAULT '',
    dst_hash     TEXT NOT NULL DEFAULT '',
    decrypted    INTEGER NOT NULL DEFAULT 0,
    summary      TEXT NOT NULL DEFAULT '',
    message_id   INTEGER
);
CREATE INDEX packets_time ON packets(received_at);
CREATE INDEX packets_hash ON packets(hash);
CREATE INDEX packets_type ON packets(payload_type, received_at);
CREATE INDEX packets_undecrypted ON packets(payload_type) WHERE decrypted = 0;

-- Every advert heard, with the path it took: the raw material for topology.
CREATE TABLE advert_observations (
    id          INTEGER PRIMARY KEY,
    public_key  TEXT NOT NULL,
    heard_at    INTEGER NOT NULL,
    advert_ts   INTEGER NOT NULL,
    route_type  INTEGER NOT NULL,
    path_len    INTEGER NOT NULL,
    path        TEXT NOT NULL DEFAULT '',
    hash_size   INTEGER NOT NULL DEFAULT 1,
    snr         REAL,
    rssi        INTEGER,
    lat         REAL,
    lon         REAL
);
CREATE INDEX advert_obs_key ON advert_observations(public_key, heard_at);
CREATE INDEX advert_obs_time ON advert_observations(heard_at);

CREATE TABLE telemetry (
    id         INTEGER PRIMARY KEY,
    public_key TEXT NOT NULL,
    ts         INTEGER NOT NULL,
    kind       TEXT NOT NULL, -- 'status' | 'lpp' | 'neighbors' | 'self'
    data       TEXT NOT NULL
);
CREATE INDEX telemetry_key ON telemetry(public_key, kind, ts);

CREATE TABLE radio_samples (
    ts          INTEGER PRIMARY KEY,
    noise_floor INTEGER,
    last_rssi   INTEGER,
    last_snr    REAL,
    tx_air_secs INTEGER,
    rx_air_secs INTEGER,
    battery_mv  INTEGER,
    data        TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE traces (
    id          INTEGER PRIMARY KEY,
    ts          INTEGER NOT NULL,
    user_id     INTEGER,
    run_id      INTEGER,
    hash_size   INTEGER NOT NULL,
    path        TEXT NOT NULL, -- hex hop hashes, comma separated
    ok          INTEGER NOT NULL,
    snrs        TEXT NOT NULL DEFAULT '[]',
    duration_ms INTEGER,
    error       TEXT NOT NULL DEFAULT ''
);
CREATE INDEX traces_ts ON traces(ts);

CREATE TABLE neighbors (
    id            INTEGER PRIMARY KEY,
    repeater_key  TEXT NOT NULL,
    neighbor      TEXT NOT NULL, -- pubkey prefix hex
    snr           REAL,
    heard_secs_ago INTEGER,
    ts            INTEGER NOT NULL
);
CREATE INDEX neighbors_rep ON neighbors(repeater_key, ts);

CREATE TABLE diag_runs (
    id          INTEGER PRIMARY KEY,
    kind        TEXT NOT NULL,
    params      TEXT NOT NULL,
    status      TEXT NOT NULL,
    result      TEXT NOT NULL DEFAULT '{}',
    user_id     INTEGER,
    started_at  INTEGER NOT NULL,
    finished_at INTEGER NOT NULL DEFAULT 0
);

-- Integrations ---------------------------------------------------------------

CREATE TABLE integrations (
    id         INTEGER PRIMARY KEY,
    type       TEXT NOT NULL,
    name       TEXT NOT NULL,
    enabled    INTEGER NOT NULL DEFAULT 1,
    config     BLOB NOT NULL, -- JSON, encrypted at rest (may hold credentials)
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    last_error TEXT NOT NULL DEFAULT '',
    last_ok_at INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE push_subscriptions (
    id         INTEGER PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    endpoint   TEXT NOT NULL UNIQUE,
    p256dh     TEXT NOT NULL,
    auth       TEXT NOT NULL,
    label      TEXT NOT NULL DEFAULT '',
    filters    TEXT NOT NULL DEFAULT '{}',
    created_at INTEGER NOT NULL
);
