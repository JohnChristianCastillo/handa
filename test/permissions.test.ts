// Every rule through the real API, before the lock, between lock and start,
// and after the start, for the author, another guest, a non-guest and the admin.

import { describe, expect, it } from "vitest";
import type { AdminPerson, PartyView } from "../src/shared/api";
import { addPeople, adminJson, adminRequest, apiJson, createParty, loginAs, setPhase, siteRequest } from "./helpers";

type Phase = "open" | "locked" | "over";
const PHASES: Phase[] = ["open", "locked", "over"];

interface World {
  partyId: string;
  ana: AdminPerson;
  ben: AdminPerson;
  cookies: { ana: string; ben: string; cy: string };
  /** Ana's idea, nobody took it. */
  anaIdea: string;
  /** Ana's idea, Ben took it. */
  anaIdeaTakenByBen: string;
  /** Ben's idea, nobody took it. */
  benIdea: string;
  /** Ben's idea, Ana took it. */
  benIdeaTakenByAna: string;
}

/** Ana and Ben are guests, Cy is not. Ideas are made before the lock, then the party moves to `phase`. */
async function setup(phase: Phase): Promise<World> {
  const [ana, ben, cy] = await addPeople("Ana", "Ben", "Cy");
  const view = await createParty({ guests: [ana!, ben!] });
  const partyId = view.party.id;
  const cookies = { ana: await loginAs(ana!), ben: await loginAs(ben!), cy: await loginAs(cy!) };
  const add = async (cookie: string, name: string) => {
    const res = await apiJson<PartyView>(`/parties/${partyId}/ideas`, {
      method: "POST",
      cookie,
      body: { name, course: "main" },
    });
    return res.ideas.find((idea) => idea.name === name)!.id;
  };
  const anaIdea = await add(cookies.ana, "Ana idea");
  const anaIdeaTakenByBen = await add(cookies.ana, "Ana idea taken");
  const benIdea = await add(cookies.ben, "Ben idea");
  const benIdeaTakenByAna = await add(cookies.ben, "Ben idea taken");
  await apiJson(`/parties/${partyId}/ideas/${anaIdeaTakenByBen}/claim`, { method: "POST", cookie: cookies.ben });
  await apiJson(`/parties/${partyId}/ideas/${benIdeaTakenByAna}/claim`, { method: "POST", cookie: cookies.ana });
  await setPhase(partyId, phase);
  return { partyId, ana: ana!, ben: ben!, cookies, anaIdea, anaIdeaTakenByBen, benIdea, benIdeaTakenByAna };
}

/** Status and error code of a participant call. */
async function call(path: string, cookie: string, method = "GET", body?: unknown): Promise<string> {
  const res = await siteRequest(`/api${path}`, { method, cookie, body });
  if (res.ok) return String(res.status);
  const { error } = await res.json<{ error: string }>();
  return `${res.status} ${error}`;
}

async function adminCall(path: string, method = "GET", body?: unknown): Promise<string> {
  const res = await adminRequest(path, { method, body });
  if (res.ok) return String(res.status);
  const { error } = await res.json<{ error: string }>();
  return `${res.status} ${error}`;
}

const idea = { name: "Salad", course: "side" };
const edit = { name: "Better salad" };

/** Expected result per phase: open, locked, over. */
function per(phase: Phase, open: string, locked: string, over: string): string {
  return { open, locked, over }[phase];
}

describe.each(PHASES)("party %s", (phase) => {
  it("the author", async () => {
    const w = await setup(phase);
    const p = `/parties/${w.partyId}`;
    const ana = w.cookies.ana;
    expect(await call(p, ana)).toBe("200");
    expect(await call(`${p}/ideas`, ana, "POST", idea)).toBe(per(phase, "201", "201", "409 started"));
    expect(await call(`${p}/ideas/${w.anaIdeaTakenByBen}`, ana, "PATCH", edit)).toBe(
      per(phase, "409 taken", "409 locked", "409 started"),
    );
    expect(await call(`${p}/ideas/${w.anaIdeaTakenByBen}`, ana, "DELETE")).toBe(
      per(phase, "409 taken", "409 locked", "409 started"),
    );
    expect(await call(`${p}/ideas/${w.anaIdea}`, ana, "PATCH", edit)).toBe(per(phase, "200", "409 locked", "409 started"));
    expect(await call(`${p}/ideas/${w.anaIdea}/claim`, ana, "POST")).toBe(per(phase, "200", "200", "409 started"));
    // Only Ana took it, so she may still delete it before the lock.
    expect(await call(`${p}/ideas/${w.anaIdea}`, ana, "DELETE")).toBe(per(phase, "200", "409 locked", "409 started"));
    expect(await call(`${p}/ideas/${w.benIdeaTakenByAna}/claim`, ana, "DELETE")).toBe(
      per(phase, "200", "409 locked", "409 started"),
    );
  });

  it("another guest", async () => {
    const w = await setup(phase);
    const p = `/parties/${w.partyId}`;
    const ben = w.cookies.ben;
    expect(await call(p, ben)).toBe("200");
    expect(await call(`${p}/ideas`, ben, "POST", idea)).toBe(per(phase, "201", "201", "409 started"));
    expect(await call(`${p}/ideas/${w.anaIdea}`, ben, "PATCH", edit)).toBe(
      per(phase, "403 not_author", "409 locked", "409 started"),
    );
    expect(await call(`${p}/ideas/${w.anaIdea}`, ben, "DELETE")).toBe(
      per(phase, "403 not_author", "409 locked", "409 started"),
    );
    // Taking a dish someone else already took: they make it together.
    expect(await call(`${p}/ideas/${w.benIdeaTakenByAna}/claim`, ben, "POST")).toBe(per(phase, "200", "200", "409 started"));
    expect(await call(`${p}/ideas/${w.anaIdeaTakenByBen}/claim`, ben, "DELETE")).toBe(
      per(phase, "200", "409 locked", "409 started"),
    );
  });

  it("a non-guest sees nothing and can do nothing", async () => {
    const w = await setup(phase);
    const p = `/parties/${w.partyId}`;
    const cy = w.cookies.cy;
    const notFound = "404 not_found";
    expect(await call(p, cy)).toBe(notFound);
    expect(await call(`${p}/ideas`, cy, "POST", idea)).toBe(notFound);
    expect(await call(`${p}/ideas/${w.anaIdea}`, cy, "PATCH", edit)).toBe(notFound);
    expect(await call(`${p}/ideas/${w.anaIdea}`, cy, "DELETE")).toBe(notFound);
    expect(await call(`${p}/ideas/${w.anaIdea}/claim`, cy, "POST")).toBe(notFound);
    expect(await call(`${p}/ideas/${w.anaIdea}/claim`, cy, "DELETE")).toBe(notFound);
    // Same answer as for a party that does not exist.
    expect(await call("/parties/no-such-party", cy)).toBe(notFound);
  });

  it("the admin can do everything", async () => {
    const w = await setup(phase);
    const p = `/parties/${w.partyId}`;
    expect(await adminCall(p)).toBe("200");
    expect(await adminCall(`${p}/ideas`, "POST", { ...idea, suggestedBy: w.ana.id, claim: true })).toBe("201");
    expect(await adminCall(`${p}/ideas/${w.anaIdeaTakenByBen}`, "PATCH", edit)).toBe("200");
    expect(await adminCall(`${p}/ideas/${w.benIdea}/cooks/${w.ana.id}`, "PUT")).toBe("200");
    expect(await adminCall(`${p}/ideas/${w.benIdeaTakenByAna}/cooks/${w.ana.id}`, "DELETE")).toBe("200");
    expect(await adminCall(`${p}/ideas/${w.anaIdeaTakenByBen}`, "DELETE")).toBe("200");

    const view = await adminJson<PartyView>(p);
    const names = view.ideas.map((i) => i.name);
    expect(names).not.toContain("Better salad");
    expect(view.ideas.find((i) => i.id === w.benIdea)!.cooks.map((c) => c.id)).toEqual([w.ana.id]);
    expect(view.ideas.find((i) => i.id === w.benIdeaTakenByAna)!.cooks).toEqual([]);
    expect(view.ideas.find((i) => i.name === "Salad")!.cooks.map((c) => c.id)).toEqual([w.ana.id]);
  });
});
