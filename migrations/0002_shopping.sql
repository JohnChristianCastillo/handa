-- The shared shopping list of a party. Person ids are plain text, as in 0001.

CREATE TABLE shopping_item (
  id TEXT PRIMARY KEY,
  party_id TEXT NOT NULL REFERENCES party (id),
  -- The dish it is for; cleared when that dish is deleted.
  party_dish_id TEXT REFERENCES party_dish (id),
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  -- Free text such as "500 g" or "2 cans"; nothing is calculated with it.
  amount TEXT,
  added_by TEXT NOT NULL,
  -- "I'll get this": one person at a time.
  getting_by TEXT,
  bought_by TEXT,
  bought_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER,
  CHECK ((bought_by IS NULL) = (bought_at IS NULL))
);

CREATE INDEX shopping_item_party ON shopping_item (party_id);
CREATE INDEX shopping_item_dish ON shopping_item (party_dish_id);
