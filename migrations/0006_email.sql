-- Party emails: an invitation that the admin sends, and one reminder before
-- the lock. Addresses come from the connected Google account in PEOPLE; these
-- tables only say who switched emails off and what was sent.

-- A row means the person switched emails off. No row: emails are on.
CREATE TABLE email_setting (
  person_id TEXT PRIMARY KEY,
  off_at INTEGER NOT NULL
);

-- One row per party, person and kind of email. The row is claimed before
-- sending, so the same email never goes out twice:
--   sending        claimed, the send has not finished (or the Worker stopped:
--                  after 10 minutes it counts as "may not have arrived")
--   sent           accepted by Cloudflare
--   not_confirmed  the address is not a confirmed destination yet; not sent,
--                  may be tried again
--   failed         refused before sending (a documented error); may be tried again
--   unknown        any other error: it may have gone out, so it is never tried
--                  again by itself; the admin decides
CREATE TABLE email_sent (
  party_id TEXT NOT NULL REFERENCES party (id),
  person_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('invite', 'reminder')),
  sent_at INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('sending', 'sent', 'not_confirmed', 'failed', 'unknown')),
  PRIMARY KEY (party_id, person_id, kind)
);

CREATE INDEX email_sent_person ON email_sent (person_id, sent_at);
