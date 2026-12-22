import { describe, expect, it } from "vitest";
import {
  canAddIdea,
  canChangeIdea,
  canChangeOrder,
  canChangePhotoAndRecipe,
  canClaim,
  canUnclaim,
  canViewParty,
  canChangeItem,
  canDropGetting,
  canGetItem,
  canUseShopping,
  defaultLockAt,
  UPCOMING_AFTER_START_MS,
  isUpcoming,
  partyPhase,
  type Phase,
  type Viewer,
} from "../src/shared/rules";

const START = 1_800_000_000_000;
const party = { startsAt: START, lockAt: START - 36 * 60 * 60 * 1000 };
const NOW: Record<Phase, number> = { open: party.lockAt - 1, locked: party.lockAt, over: START };

const author: Viewer = { kind: "guest", personId: "ana" };
const other: Viewer = { kind: "guest", personId: "ben" };
const outsider: Viewer = { kind: "outsider" };
const admin: Viewer = { kind: "admin" };

const untaken = { suggestedBy: "ana", cookIds: [] };
const takenByAuthor = { suggestedBy: "ana", cookIds: ["ana"] };
const takenByOther = { suggestedBy: "ana", cookIds: ["ben"] };

describe("party phases", () => {
  it("switch exactly at the lock and at the start", () => {
    expect(partyPhase(party, party.lockAt - 1)).toBe("open");
    expect(partyPhase(party, party.lockAt)).toBe("locked");
    expect(partyPhase(party, START - 1)).toBe("locked");
    expect(partyPhase(party, START)).toBe("over");
    expect(isUpcoming(party, START - 1)).toBe(true);
  });

  it("keep a party upcoming until 12 hours after its start, while it is already over", () => {
    const twelveHours = 12 * 60 * 60 * 1000;
    expect(isUpcoming(party, START)).toBe(true);
    expect(partyPhase(party, START)).toBe("over");
    expect(isUpcoming(party, START + twelveHours - 1)).toBe(true);
    expect(isUpcoming(party, START + twelveHours)).toBe(false);
  });

  it("put the default lock 36 hours before the start", () => {
    expect(defaultLockAt(START)).toBe(START - 36 * 60 * 60 * 1000);
  });
});

// Expected refusal (null = allowed) per phase: open, locked, over.
type Row = [string, (now: number) => string | null, (string | null)[]];

const rows: Row[] = [
  ["outsider views", () => canViewParty(outsider), ["not_guest", "not_guest", "not_guest"]],
  ["guest views", () => canViewParty(other), [null, null, null]],
  ["admin views", () => canViewParty(admin), [null, null, null]],

  ["author adds an idea", (now) => canAddIdea(author, party, now), [null, null, "started"]],
  ["other guest adds an idea", (now) => canAddIdea(other, party, now), [null, null, "started"]],
  ["outsider adds an idea", (now) => canAddIdea(outsider, party, now), ["not_guest", "not_guest", "not_guest"]],
  ["admin adds an idea", (now) => canAddIdea(admin, party, now), [null, null, null]],

  ["author changes an untaken idea", (now) => canChangeIdea(author, party, untaken, now), [null, "locked", "started"]],
  ["author changes an idea only they took", (now) => canChangeIdea(author, party, takenByAuthor, now), [null, "locked", "started"]],
  ["author changes an idea someone else took", (now) => canChangeIdea(author, party, takenByOther, now), ["taken", "locked", "started"]],
  ["other guest changes an idea", (now) => canChangeIdea(other, party, untaken, now), ["not_author", "locked", "started"]],
  ["outsider changes an idea", (now) => canChangeIdea(outsider, party, untaken, now), ["not_guest", "not_guest", "not_guest"]],
  ["admin changes a taken idea", (now) => canChangeIdea(admin, party, takenByOther, now), [null, null, null]],

  ["author takes a dish", (now) => canClaim(author, party, now), [null, null, "started"]],
  ["other guest takes a dish", (now) => canClaim(other, party, now), [null, null, "started"]],
  ["outsider takes a dish", (now) => canClaim(outsider, party, now), ["not_guest", "not_guest", "not_guest"]],
  ["admin takes a dish for a guest", (now) => canClaim(admin, party, now), [null, null, null]],

  ["author backs out", (now) => canUnclaim(author, party, now), [null, "locked", "started"]],
  ["other guest backs out", (now) => canUnclaim(other, party, now), [null, "locked", "started"]],
  ["outsider backs out", (now) => canUnclaim(outsider, party, now), ["not_guest", "not_guest", "not_guest"]],
  ["admin backs out for a guest", (now) => canUnclaim(admin, party, now), [null, null, null]],
];

describe("rules", () => {
  it.each(rows)("%s", (_label, decide, expected) => {
    expect([decide(NOW.open), decide(NOW.locked), decide(NOW.over)]).toEqual(expected);
  });
});

describe("shopping list rules", () => {
  const host: Viewer = { kind: "guest", personId: "jo", isHost: true };
  const free = { addedBy: "ana", gettingBy: null, boughtBy: null };
  const benGets = { addedBy: "ana", gettingBy: "ben", boughtBy: null };
  const bought = { addedBy: "ana", gettingBy: null, boughtBy: "ben" };
  const ended = START + UPCOMING_AFTER_START_MS;

  it("ignore the lock and close once the party is no longer upcoming", () => {
    for (const now of [NOW.open, NOW.locked, NOW.over, ended - 1]) expect(canUseShopping(other, party, now)).toBeNull();
    expect(canUseShopping(other, party, ended)).toBe("ended");
    expect(canUseShopping(admin, party, ended)).toBeNull();
    expect(canUseShopping(outsider, party, NOW.open)).toBe("not_guest");
  });

  it("let only the adder, the host and the admin change an item", () => {
    expect(canChangeItem(author, party, free, NOW.locked)).toBeNull();
    expect(canChangeItem(other, party, free, NOW.open)).toBe("not_author");
    expect(canChangeItem(host, party, free, NOW.over)).toBeNull();
    expect(canChangeItem(admin, party, free, ended)).toBeNull();
    expect(canChangeItem(author, party, free, ended)).toBe("ended");
  });

  it("give an item to one person at a time, and only before it is bought", () => {
    expect(canGetItem(author, party, free, NOW.locked)).toBeNull();
    expect(canGetItem(other, party, benGets, NOW.open)).toBeNull();
    expect(canGetItem(author, party, benGets, NOW.open)).toBe("getting");
    expect(canGetItem(author, party, bought, NOW.open)).toBe("bought");
    expect(canGetItem(admin, party, free, NOW.open)).toBe("not_guest");
  });

  it("let the person getting it, the host and the admin take it back", () => {
    expect(canDropGetting(other, party, benGets, NOW.locked)).toBeNull();
    expect(canDropGetting(author, party, benGets, NOW.open)).toBe("not_author");
    expect(canDropGetting(host, party, benGets, NOW.open)).toBeNull();
    expect(canDropGetting(admin, party, benGets, NOW.open)).toBeNull();
    expect(canDropGetting(other, party, benGets, ended)).toBe("ended");
  });
});

describe("dish photo", () => {
  const idea = { suggestedBy: "ana", cookIds: ["ben"] };

  it("the author, a cook, the host and the admin may change it; others may not", () => {
    expect(canChangePhotoAndRecipe({ kind: "guest", personId: "ana" }, idea)).toBeNull();
    expect(canChangePhotoAndRecipe({ kind: "guest", personId: "ben" }, idea)).toBeNull();
    expect(canChangePhotoAndRecipe({ kind: "guest", personId: "john", isHost: true }, idea)).toBeNull();
    expect(canChangePhotoAndRecipe({ kind: "admin" }, idea)).toBeNull();
    expect(canChangePhotoAndRecipe({ kind: "guest", personId: "cy" }, idea)).toBe("not_author");
    expect(canChangePhotoAndRecipe({ kind: "outsider" }, idea)).toBe("not_guest");
  });

  it("lets only the host and the admin change the order", () => {
    expect(canChangeOrder({ kind: "guest", personId: "john", isHost: true })).toBeNull();
    expect(canChangeOrder({ kind: "admin" })).toBeNull();
    expect(canChangeOrder({ kind: "guest", personId: "ana" })).toBe("not_author");
    expect(canChangeOrder({ kind: "outsider" })).toBe("not_guest");
  });
});
