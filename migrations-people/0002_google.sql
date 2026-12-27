-- A Google account connected to a person, so they can log in with Google
-- instead of their personal link. Only Google's account id and the email
-- address are kept. Connecting is possible only from a personal link, so
-- every row belongs to someone who was invited.

CREATE TABLE google_account (
  person_id TEXT PRIMARY KEY REFERENCES person (id),
  -- Google's stable account id. One Google account belongs to one person.
  sub TEXT NOT NULL UNIQUE CHECK (length(sub) > 0),
  -- For sending mail and for the admin page. It can change at Google, so it
  -- is updated on every login.
  email TEXT NOT NULL,
  connected_at INTEGER NOT NULL
);
