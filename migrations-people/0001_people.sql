-- People and their logins. This database is meant to be shared by several
-- family apps, so nothing here is specific to one app. Times are UTC
-- milliseconds.

CREATE TABLE person (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  -- The person who runs the apps. At most one.
  is_host INTEGER NOT NULL DEFAULT 0 CHECK (is_host IN (0, 1)),
  -- Part of the personal link. Raising it invalidates the old link.
  link_version INTEGER NOT NULL DEFAULT 1 CHECK (link_version >= 1),
  -- SHA-256 of the current personal link token; the token itself is never stored.
  token_hash TEXT UNIQUE,
  removed_at INTEGER,
  created_at INTEGER NOT NULL
);

CREATE UNIQUE INDEX person_single_host ON person (is_host) WHERE is_host = 1;

-- Names are unique, ignoring case, among people who are not removed.
CREATE UNIQUE INDEX person_live_name ON person (name COLLATE NOCASE) WHERE removed_at IS NULL;

-- One row per browser that opened a personal link. The cookie holds a random
-- id; only its hash is stored.
CREATE TABLE login (
  id_hash TEXT PRIMARY KEY,
  person_id TEXT NOT NULL REFERENCES person (id),
  app TEXT NOT NULL CHECK (app IN ('handa', 'regalo')),
  created_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  revoked_at INTEGER
);

CREATE INDEX login_person ON login (person_id);
