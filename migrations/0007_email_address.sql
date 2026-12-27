-- Adding addresses to Cloudflare's list of confirmed destinations. One row per
-- address, claimed before asking Cloudflare, so the same address is never sent
-- twice at the same moment and is tried at most once a day. The address itself
-- is not kept here, only its SHA-256 (it lives with the Google account in PEOPLE).
--   trying       claimed, no answer yet (or the Worker stopped halfway)
--   added        accepted; Cloudflare emails the person a confirmation link
--   limit        refused, the account's list is full
--   no_access    refused, the token is wrong or lacks the permission
--   refused      refused for another reason; code is Cloudflare's error number
--   unavailable  Cloudflare could not be reached or had a problem
CREATE TABLE email_address (
  address_hash TEXT PRIMARY KEY,
  tried_at INTEGER NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('trying', 'added', 'limit', 'no_access', 'refused', 'unavailable')),
  code INTEGER
);
