-- One recipe per dish: a link, typed text, or both. It belongs to the dish,
-- not to its use in one party, so it comes along when the dish is used again.

CREATE TABLE recipe (
  dish_id TEXT PRIMARY KEY REFERENCES dish (id),
  url TEXT CHECK (url IS NULL OR length(url) BETWEEN 1 AND 2000),
  body TEXT CHECK (body IS NULL OR length(body) BETWEEN 1 AND 10000),
  updated_by TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  CHECK (url IS NOT NULL OR body IS NOT NULL)
);
