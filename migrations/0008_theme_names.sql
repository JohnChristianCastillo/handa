-- The app decides which themes exist (THEMES in src/shared/rules.ts), so a new
-- theme no longer needs a migration. SQLite cannot drop a CHECK, so the column
-- is replaced; the table itself is never rebuilt, because guests, dishes,
-- shopping items and emails point to it.

ALTER TABLE party ADD COLUMN theme_next TEXT NOT NULL DEFAULT 'everyday';
UPDATE party SET theme_next = theme;
ALTER TABLE party DROP COLUMN theme;
ALTER TABLE party RENAME COLUMN theme_next TO theme;
