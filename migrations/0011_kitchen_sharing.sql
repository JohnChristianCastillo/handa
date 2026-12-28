-- Sharing a kitchen: two or more people use the kitchen of one of them. Person
-- ids are plain text, as in 0001.

-- Only for people who joined someone else's kitchen. The key makes it one
-- kitchen at a time. Their own kitchen stays as it is until they leave.
CREATE TABLE kitchen_member (
  person_id TEXT PRIMARY KEY,
  kitchen_id TEXT NOT NULL REFERENCES kitchen (id),
  joined_at INTEGER NOT NULL
);

CREATE INDEX kitchen_member_kitchen ON kitchen_member (kitchen_id);

-- Invitations nobody answered yet. Joining, "No thanks" and "Take back" delete
-- the row.
CREATE TABLE kitchen_invite (
  kitchen_id TEXT NOT NULL REFERENCES kitchen (id),
  person_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (kitchen_id, person_id)
);

CREATE INDEX kitchen_invite_person ON kitchen_invite (person_id);
