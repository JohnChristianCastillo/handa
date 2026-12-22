-- One optional photo per dish in a party. The files live in R2 under
-- "<partyId>/<photo_id>" (large) and "<partyId>/<photo_id>-thumb".
-- A new photo always gets a new id.

ALTER TABLE party_dish ADD COLUMN photo_id TEXT;
