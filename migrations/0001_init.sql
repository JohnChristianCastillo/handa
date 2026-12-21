-- Parties, dishes and claims. People live in the separate PEOPLE database:
-- person ids here are plain text without foreign keys, because D1 cannot join
-- or reference across databases. Times are UTC milliseconds.

CREATE TABLE party (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  starts_at INTEGER NOT NULL,
  -- After this, participants can no longer back out or change ideas.
  lock_at INTEGER NOT NULL,
  theme TEXT NOT NULL DEFAULT 'everyday' CHECK (theme IN ('everyday', 'christmas')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CHECK (lock_at <= starts_at)
);

CREATE TABLE party_guest (
  party_id TEXT NOT NULL REFERENCES party (id),
  person_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  removed_at INTEGER,
  PRIMARY KEY (party_id, person_id)
);

CREATE INDEX party_guest_person ON party_guest (person_id);

-- A dish on its own, independent of any party.
CREATE TABLE dish (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  course TEXT NOT NULL CHECK (course IN ('starter', 'main', 'side', 'dessert', 'drinks', 'other')),
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

-- A dish idea in one party. It keeps its own name and course, so a party
-- never changes when the dish does.
CREATE TABLE party_dish (
  id TEXT PRIMARY KEY,
  party_id TEXT NOT NULL REFERENCES party (id),
  dish_id TEXT NOT NULL REFERENCES dish (id),
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  course TEXT NOT NULL CHECK (course IN ('starter', 'main', 'side', 'dessert', 'drinks', 'other')),
  note TEXT,
  suggested_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER
);

CREATE INDEX party_dish_party ON party_dish (party_id);

-- "I'll make this". Several people can cook the same dish.
CREATE TABLE claim (
  id TEXT PRIMARY KEY,
  party_dish_id TEXT NOT NULL REFERENCES party_dish (id),
  person_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  ended_at INTEGER
);

-- One open claim per dish and person.
CREATE UNIQUE INDEX claim_open ON claim (party_dish_id, person_id) WHERE ended_at IS NULL;
CREATE INDEX claim_person ON claim (person_id);
