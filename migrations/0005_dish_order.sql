-- The host's order of the dishes within a course, shared by everyone.
-- Dishes are listed by COALESCE(sort_order, created_at), then id:
--   * "Change order" writes 0, 1, 2, ... for the dishes it was given, which
--     always sort before any timestamp;
--   * a dish without a value (new, or never ordered) follows them, oldest
--     first, as before this column existed;
--   * a dish moved to another course gets the time of the move, so it lands
--     at the end of that course.

ALTER TABLE party_dish ADD COLUMN sort_order INTEGER;
