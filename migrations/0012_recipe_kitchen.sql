-- "My kitchen": the people who use the same kitchen as the owner can read this
-- recipe. Both columns empty: only its owner. `shared_at` stays "everyone with
-- Kitchen", and then this one is empty. Existing private recipes start as
-- "only me", also in a shared kitchen.
ALTER TABLE own_recipe ADD COLUMN kitchen_shared_at INTEGER;
