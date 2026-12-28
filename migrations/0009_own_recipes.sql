-- Kitchen: people the admin switches on get recipes of their own. Person ids
-- are plain text, as in 0001. Not to be confused with `recipe` (0004), which is
-- the recipe text of a dish in a party.

-- Who has Kitchen. Switching off sets off_at and keeps the row, so switching
-- on again brings everything back, the limit included.
CREATE TABLE kitchen_access (
  person_id TEXT PRIMARY KEY,
  given_at INTEGER NOT NULL,
  off_at INTEGER,
  -- How many recipes this person may have. Empty: the default in the code.
  recipe_limit INTEGER CHECK (recipe_limit IS NULL OR recipe_limit BETWEEN 1 AND 500)
);

-- A recipe belongs to one person. Its photo files live in R2 under
-- "recipes/<id>/<photo_id>" (large) and "recipes/<id>/<photo_id>-thumb".
CREATE TABLE own_recipe (
  id TEXT PRIMARY KEY,
  person_id TEXT NOT NULL,
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  course TEXT NOT NULL CHECK (course IN ('starter', 'main', 'side', 'dessert', 'drinks', 'other')),
  url TEXT CHECK (url IS NULL OR length(url) BETWEEN 1 AND 2000),
  body TEXT CHECK (body IS NULL OR length(body) BETWEEN 1 AND 10000),
  -- Free text such as "4" or "6 to 8 people".
  serves TEXT CHECK (serves IS NULL OR length(serves) BETWEEN 1 AND 40),
  photo_id TEXT,
  -- Empty: private. Otherwise everyone with Kitchen can read it.
  shared_at INTEGER,
  created_at INTEGER NOT NULL,
  -- The version of the text and ingredients; goes up with every save.
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER
);

CREATE INDEX own_recipe_person ON own_recipe (person_id);

-- An ingredient keeps its id for as long as it is in the recipe.
CREATE TABLE own_recipe_ingredient (
  id TEXT PRIMARY KEY,
  recipe_id TEXT NOT NULL REFERENCES own_recipe (id),
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  amount TEXT,
  position INTEGER NOT NULL
);

CREATE INDEX own_recipe_ingredient_recipe ON own_recipe_ingredient (recipe_id);
