import { describe, expect, it } from "vitest";
import type {
  AdminOpenAsMeResponse,
  AdminPartiesResponse,
  AdminPeopleResponse,
  AdminPersonResponse,
  MeResponse,
  PartyView,
} from "../src/shared/api";
import {
  addPeople,
  adminJson,
  adminRequest,
  apiJson,
  cookieFrom,
  createParty,
  DAY,
  HOUR,
  loginAs,
  setGuests,
  setPhase,
  siteRequest,
  uniqueName,
} from "./helpers";

describe("admin: people", () => {
  it("adds several people at once and lists them", async () => {
    const names = [uniqueName("Ana"), uniqueName("Ben")];
    const res = await adminRequest("/people", { method: "POST", body: { names } });
    expect(res.status).toBe(201);
    const { people } = await res.json<AdminPeopleResponse>();
    for (const name of names) {
      expect(people.find((p) => p.name === name)).toMatchObject({ isHost: false, hasLink: false, linkVersion: 1 });
    }
  });

  it("refuses names that exist already, ignoring case, and adds none of the batch", async () => {
    const [ana] = await addPeople("Ana");
    const fresh = uniqueName("Fresh");
    const res = await adminRequest("/people", { method: "POST", body: { names: [fresh, ana!.name.toUpperCase()] } });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "name_taken", names: [ana!.name] });
    const dupes = await adminRequest("/people", { method: "POST", body: { names: [fresh, fresh.toLowerCase()] } });
    expect(dupes.status).toBe(409);
    const { people } = await adminJson<AdminPeopleResponse>("/people");
    expect(people.some((p) => p.name === fresh)).toBe(false);
  });

  it("validates names: trimmed, not empty, at most 80 characters", async () => {
    for (const names of [[""], ["   "], ["x".repeat(81)], []]) {
      expect((await adminRequest("/people", { method: "POST", body: { names } })).status).toBe(400);
    }
    const name = `  ${uniqueName("Spaces")}  `;
    const { people } = await adminJson<AdminPeopleResponse>("/people", { method: "POST", body: { names: [name] } });
    expect(people.some((p) => p.name === name.trim())).toBe(true);
  });

  it("renames, refusing a name someone else has", async () => {
    const [ana, ben] = await addPeople("Ana", "Ben");
    const newName = uniqueName("Anna");
    const { person } = await adminJson<AdminPersonResponse>(`/people/${ana!.id}`, {
      method: "PATCH",
      body: { name: newName },
    });
    expect(person.name).toBe(newName);
    const clash = await adminRequest(`/people/${ana!.id}`, { method: "PATCH", body: { name: ben!.name } });
    expect(clash.status).toBe(409);
    // Changing only the case of your own name is fine.
    expect((await adminRequest(`/people/${ana!.id}`, { method: "PATCH", body: { name: newName.toUpperCase() } })).status).toBe(200);
  });

  it("marks exactly one person as me, and opens the app as that person", async () => {
    const [ana, ben] = await addPeople("Ana", "Ben");
    await adminJson(`/people/${ana!.id}/me`, { method: "POST" });
    const { people } = await adminJson<AdminPeopleResponse>(`/people/${ben!.id}/me`, { method: "POST" });
    expect(people.filter((p) => p.isHost).map((p) => p.id)).toEqual([ben!.id]);

    const party = await createParty({ guests: [ben!] });
    const res = await adminRequest("/open-as-me", { method: "POST" });
    expect(res.status).toBe(200);
    expect(await res.json<AdminOpenAsMeResponse>()).toEqual({ path: `/p/${party.party.id}` });
    const me = await apiJson<MeResponse>("/me", { cookie: cookieFrom(res) });
    expect(me.me.id).toBe(ben!.id);
  });

  it("removes a person: gone from the list, logins and host mark gone, name free again", async () => {
    const [ana] = await addPeople("Ana");
    const view = await createParty({ guests: [ana!] });
    await adminJson(`/people/${ana!.id}/me`, { method: "POST" });
    expect((await adminRequest(`/people/${ana!.id}`, { method: "DELETE" })).status).toBe(204);

    const { people } = await adminJson<AdminPeopleResponse>("/people");
    expect(people.some((p) => p.id === ana!.id)).toBe(false);
    expect((await adminRequest("/open-as-me", { method: "POST" })).status).toBe(409);
    // A removed person cannot be ticked again, and their name can be reused.
    expect((await adminRequest(`/parties/${view.party.id}/guests`, { method: "PUT", body: { personIds: [ana!.id] } })).status).toBe(400);
    expect((await adminRequest("/people", { method: "POST", body: { names: [ana!.name] } })).status).toBe(201);
  });

  it("removing a person unticks them from parties that have not started, keeping their ideas", async () => {
    const [ana, ben] = await addPeople("Ana", "Ben");
    const upcoming = await createParty({ guests: [ana!, ben!] });
    const started = await createParty({ guests: [ana!, ben!] });
    const cookie = await loginAs(ana!);
    for (const view of [upcoming, started]) {
      await apiJson(`/parties/${view.party.id}/ideas`, {
        method: "POST",
        cookie,
        body: { name: "Soup", course: "starter", claim: true },
      });
    }
    await setPhase(started.party.id, "over");
    expect((await adminRequest(`/people/${ana!.id}`, { method: "DELETE" })).status).toBe(204);

    // Not started yet: Ana is unticked and her claim ends; her idea stays.
    const after = await adminJson<PartyView>(`/parties/${upcoming.party.id}`);
    expect(after.guests.map((g) => g.id)).toEqual([ben!.id]);
    expect(after.ideas[0]!.suggestedBy).toEqual({ id: ana!.id, name: ana!.name });
    expect(after.ideas[0]!.cooks).toEqual([]);

    // Started: nothing changes, and her name still shows.
    const kept = await adminJson<PartyView>(`/parties/${started.party.id}`);
    expect(kept.guests.map((g) => g.id).sort()).toEqual([ana!.id, ben!.id].sort());
    expect(kept.guests.find((g) => g.id === ana!.id)!.name).toBe(ana!.name);
    expect(kept.ideas[0]!.cooks).toEqual([{ id: ana!.id, name: ana!.name }]);
  });

  it("answers 404 for unknown people", async () => {
    expect((await adminRequest("/people/nobody", { method: "PATCH", body: { name: "X" } })).status).toBe(404);
    expect((await adminRequest("/people/nobody/link", { method: "POST" })).status).toBe(404);
    expect((await adminRequest("/people/nobody", { method: "DELETE" })).status).toBe(404);
  });
});

describe("admin: parties", () => {
  it("creates a party with the lock 36 hours before the start by default", async () => {
    const startsAt = Date.now() + 10 * DAY;
    const res = await adminRequest("/parties", { method: "POST", body: { name: uniqueName("Xmas"), startsAt, theme: "christmas" } });
    expect(res.status).toBe(201);
    const { party, guests, ideas } = await res.json<PartyView>();
    expect(party).toMatchObject({ startsAt, lockAt: startsAt - 36 * HOUR, theme: "christmas" });
    expect(guests).toEqual([]);
    expect(ideas).toEqual([]);
    const { parties } = await adminJson<AdminPartiesResponse>("/parties");
    expect(parties.find((p) => p.id === party.id)).toMatchObject({ guestCount: 0, ideaCount: 0 });
  });

  // Written out, so a theme that disappears from the rules by mistake fails here: parties keep its id.
  it.each(["everyday", "stilllife", "laidtable", "traditional", "fiesta", "christmas", "newyear", "balloons", "cake", "flowers"])(
    "creates a party in the theme %s and changes an existing one to it",
    async (theme) => {
      const startsAt = Date.now() + 10 * DAY;
      const res = await adminRequest("/parties", { method: "POST", body: { name: uniqueName("Themed"), startsAt, theme } });
      expect(res.status).toBe(201);
      expect((await res.json<PartyView>()).party.theme).toBe(theme);
      const { party } = await createParty();
      const view = await adminJson<PartyView>(`/parties/${party.id}`, { method: "PATCH", body: { theme } });
      expect(view.party.theme).toBe(theme);
    },
  );

  it("refuses a lock after the start and unknown themes", async () => {
    const startsAt = Date.now() + DAY;
    expect((await adminRequest("/parties", { method: "POST", body: { name: "X", startsAt, lockAt: startsAt + 1 } })).status).toBe(400);
    expect((await adminRequest("/parties", { method: "POST", body: { name: "X", startsAt, theme: "halloween" } })).status).toBe(400);
    const { party } = await createParty();
    expect((await adminRequest(`/parties/${party.id}`, { method: "PATCH", body: { theme: "halloween" } })).status).toBe(400);
    expect((await adminRequest(`/parties/${party.id}`, { method: "PATCH", body: { lockAt: party.startsAt + 1 } })).status).toBe(400);
  });

  it("edits a party; moving the start moves the lock along", async () => {
    const { party } = await createParty();
    const startsAt = party.startsAt + 2 * DAY;
    const view = await adminJson<PartyView>(`/parties/${party.id}`, {
      method: "PATCH",
      body: { startsAt, name: "Renamed" },
    });
    expect(view.party).toMatchObject({ name: "Renamed", startsAt, lockAt: party.lockAt + 2 * DAY, theme: "everyday" });
    const locked = await adminJson<PartyView>(`/parties/${party.id}`, { method: "PATCH", body: { lockAt: startsAt } });
    expect(locked.party.lockAt).toBe(startsAt);
  });

  it("ticks guests; unticking ends their claims in that party only", async () => {
    const [ana, ben] = await addPeople("Ana", "Ben");
    const one = await createParty({ guests: [ana!, ben!] });
    const two = await createParty({ guests: [ana!] });
    expect(one.guests.map((g) => g.id).sort()).toEqual([ana!.id, ben!.id].sort());
    const cookie = await loginAs(ana!);
    for (const view of [one, two]) {
      await apiJson(`/parties/${view.party.id}/ideas`, {
        method: "POST",
        cookie,
        body: { name: "Pie", course: "dessert", claim: true },
      });
    }
    const unticked = await setGuests(one.party.id, [ben!]);
    expect(unticked.guests.map((g) => g.id)).toEqual([ben!.id]);
    expect(unticked.ideas[0]!.cooks).toEqual([]);
    // Ana's idea stays; her claim in the other party stays too.
    expect(unticked.ideas[0]!.suggestedBy.id).toBe(ana!.id);
    expect((await adminJson<PartyView>(`/parties/${two.party.id}`)).ideas[0]!.cooks.map((c) => c.id)).toEqual([ana!.id]);
    expect((await siteRequest(`/api/parties/${one.party.id}`, { cookie })).status).toBe(404);

    // Ticked again: back in, without the old claim.
    const back = await setGuests(one.party.id, [ana!, ben!]);
    expect(back.guests).toHaveLength(2);
    expect(back.ideas[0]!.cooks).toEqual([]);
    expect((await siteRequest(`/api/parties/${one.party.id}`, { cookie })).status).toBe(200);
  });

  it("claims only for guests and adds ideas only in a guest's name", async () => {
    const [ana, cy] = await addPeople("Ana", "Cy");
    const view = await createParty({ guests: [ana!] });
    const p = `/parties/${view.party.id}`;
    expect((await adminRequest(`${p}/ideas`, { method: "POST", body: { name: "X", course: "main", suggestedBy: cy!.id } })).status).toBe(400);
    const added = await adminJson<PartyView>(`${p}/ideas`, {
      method: "POST",
      body: { name: "Ham", course: "main", suggestedBy: ana!.id },
    });
    const ideaId = added.ideas[0]!.id;
    expect((await adminRequest(`${p}/ideas/${ideaId}/cooks/${cy!.id}`, { method: "PUT" })).status).toBe(400);
    expect((await adminRequest(`${p}/ideas/nope/cooks/${ana!.id}`, { method: "PUT" })).status).toBe(404);
    expect((await adminRequest(`/parties/nope/ideas/${ideaId}`, { method: "DELETE" })).status).toBe(404);
  });

  it("works for people without the app: John adds and claims, they keep it once they log in", async () => {
    const [gran] = await addPeople("Gran");
    const view = await createParty({ guests: [gran!] });
    await adminJson(`/parties/${view.party.id}/ideas`, {
      method: "POST",
      body: { name: "Trifle", course: "dessert", suggestedBy: gran!.id, claim: true },
    });
    const me = await apiJson<MeResponse>("/me", { cookie: await loginAs(gran!) });
    expect(me.upcoming[0]!.myDishes.map((d) => d.name)).toEqual(["Trifle"]);
  });
});
