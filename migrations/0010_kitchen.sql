-- The kitchen: one shopping list and one calendar. The list is worked out from
-- the meals and their recipes; only the ticks are stored. Person ids are plain
-- text, as in 0001.

-- Everyone with Kitchen owns one, made the first time it is needed.
CREATE TABLE kitchen (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL
);

-- One entry, with or without a recipe, with or without a day. A recipe ticked
-- for the shopping list is a meal without a day.
CREATE TABLE meal (
  id TEXT PRIMARY KEY,
  kitchen_id TEXT NOT NULL REFERENCES kitchen (id),
  recipe_id TEXT REFERENCES own_recipe (id),
  -- Follows the recipe until someone types another one. Kept here, so the meal
  -- still has a name when its recipe is gone.
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  -- Text, so that 0.5 is never a rounding question.
  scale TEXT NOT NULL DEFAULT '1' CHECK (scale IN ('0.5', '1', '2', '3')),
  -- "2026-12-25" in Brussels, never a timestamp.
  day TEXT CHECK (day IS NULL OR day GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  title TEXT CHECK (title IS NULL OR length(title) BETWEEN 1 AND 30),
  added_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  done_at INTEGER,
  deleted_at INTEGER
);

-- Without the deleted ones: every unticked recipe leaves one behind.
CREATE INDEX meal_kitchen_day ON meal (kitchen_id, day) WHERE deleted_at IS NULL;

-- For renaming the open meals of a recipe.
CREATE INDEX meal_recipe ON meal (recipe_id) WHERE done_at IS NULL AND deleted_at IS NULL;

-- A recipe is on the list once, also after a double tap.
CREATE UNIQUE INDEX meal_on_list ON meal (kitchen_id, recipe_id)
  WHERE recipe_id IS NOT NULL AND day IS NULL AND done_at IS NULL AND deleted_at IS NULL;

-- Things added to the list by hand.
CREATE TABLE kitchen_item (
  id TEXT PRIMARY KEY,
  kitchen_id TEXT NOT NULL REFERENCES kitchen (id),
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  amount TEXT,
  added_by TEXT NOT NULL,
  got_by TEXT,
  got_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER
);

CREATE INDEX kitchen_item_kitchen ON kitchen_item (kitchen_id) WHERE deleted_at IS NULL;

-- A row means: we have this ingredient for this meal. The ingredient may leave
-- the recipe later; its row then no longer counts for anything.
CREATE TABLE meal_got (
  meal_id TEXT NOT NULL REFERENCES meal (id),
  ingredient_id TEXT NOT NULL,
  got_by TEXT NOT NULL,
  got_at INTEGER NOT NULL,
  PRIMARY KEY (meal_id, ingredient_id)
);

-- Usually at home, by the name in small letters with single spaces.
CREATE TABLE kitchen_pantry (
  kitchen_id TEXT NOT NULL REFERENCES kitchen (id),
  name_key TEXT NOT NULL,
  PRIMARY KEY (kitchen_id, name_key)
);
