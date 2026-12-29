-- The look each person picked for their kitchen pages. Beside "who has Kitchen",
-- because that row is read for every kitchen page anyway. Empty: the standard
-- look. The API knows which looks exist, so a new one needs no migration.
ALTER TABLE kitchen_access ADD COLUMN theme TEXT;

-- How often it was changed in the hour that began at theme_hour_at.
ALTER TABLE kitchen_access ADD COLUMN theme_changes INTEGER NOT NULL DEFAULT 0;
ALTER TABLE kitchen_access ADD COLUMN theme_hour_at INTEGER;
