// Dish photos through the real API: who may add, change and remove one (in
// every phase), who may see it, what is accepted, and that old files go.

import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import type { ParticipantPartyResponse, PartyView } from "../src/shared/api";
import { LIMITS } from "../src/shared/rules";
import { addPeople, adminJson, adminRequest, apiJson, createParty, loginAs, ORIGIN, setPhase, siteRequest, testApp } from "./helpers";

type Phase = "open" | "locked" | "over";

interface World {
  partyId: string;
  /** Ana's idea; Ben makes it. */
  ideaId: string;
  cookies: { ana: string; ben: string; cy: string; host: string; ed: string };
}

/**
 * Ana, Ben, Cy and the host are guests, Ed is not. Ana adds the idea and Ben
 * takes it before the lock, then the party moves to `phase`.
 */
async function setup(phase: Phase = "open"): Promise<World> {
  const [ana, ben, cy, host, ed] = await addPeople("Ana", "Ben", "Cy", "Host", "Ed");
  await adminJson(`/people/${host!.id}/me`, { method: "POST" });
  const view = await createParty({ guests: [ana!, ben!, cy!, host!] });
  const partyId = view.party.id;
  const cookies = {
    ana: await loginAs(ana!),
    ben: await loginAs(ben!),
    cy: await loginAs(cy!),
    host: await loginAs(host!),
    ed: await loginAs(ed!),
  };
  const added = await apiJson<PartyView>(`/parties/${partyId}/ideas`, {
    method: "POST",
    cookie: cookies.ana,
    body: { name: "Lumpia", course: "starter" },
  });
  const ideaId = added.ideas.find((idea) => idea.name === "Lumpia")!.id;
  await apiJson(`/parties/${partyId}/ideas/${ideaId}/claim`, { method: "POST", cookie: cookies.ben });
  if (phase !== "open") await setPhase(partyId, phase);
  return { partyId, ideaId, cookies };
}

/** Bytes that start like a JPEG, `size` long, ending in `mark` so files can be told apart. */
function jpeg(size: number, mark = 1): Uint8Array {
  const bytes = new Uint8Array(size);
  bytes.set([0xff, 0xd8, 0xff, 0xe0]);
  bytes[size - 1] = mark;
  return bytes;
}

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

interface UploadOptions {
  full?: Uint8Array | null;
  thumb?: Uint8Array | null;
  headers?: Record<string, string>;
}

/** PUT of a photo as the browser sends it: multipart with `full` and `thumb`, declared as JPEG. */
async function upload(w: World, cookie: string, ideaId: string, options: UploadOptions = {}): Promise<Response> {
  const form = new FormData();
  const full = options.full === undefined ? jpeg(2000) : options.full;
  const thumb = options.thumb === undefined ? jpeg(300) : options.thumb;
  if (full) form.append("full", new File([full], "photo.jpg", { type: "image/jpeg" }));
  if (thumb) form.append("thumb", new File([thumb], "thumb.jpg", { type: "image/jpeg" }));
  return testApp.request(
    `${ORIGIN}/api/parties/${w.partyId}/ideas/${ideaId}/photo`,
    { method: "PUT", body: form, headers: { Origin: ORIGIN, Cookie: cookie, ...options.headers } },
    env,
  );
}

async function uploaded(w: World, cookie: string, options: UploadOptions = {}): Promise<string> {
  const res = await upload(w, cookie, w.ideaId, options);
  expect(res.status).toBe(200);
  const photoId = photoOf(await res.json<ParticipantPartyResponse>(), w.ideaId);
  expect(photoId).toMatch(/^[A-Za-z0-9_-]{22}$/);
  return photoId!;
}

function removePhoto(w: World, cookie: string, ideaId = w.ideaId): Promise<Response> {
  return siteRequest(`/api/parties/${w.partyId}/ideas/${ideaId}/photo`, { method: "DELETE", cookie });
}

function photoOf(view: PartyView, ideaId: string): string | null | undefined {
  return view.ideas.find((idea) => idea.id === ideaId)?.photoId;
}

async function current(w: World): Promise<PartyView> {
  return apiJson<PartyView>(`/parties/${w.partyId}`, { cookie: w.cookies.cy });
}

function getPhoto(w: World, cookie: string, photoId: string, size: "" | "/thumb" = "", partyId = w.partyId): Promise<Response> {
  return siteRequest(`/api/parties/${partyId}/photos/${photoId}${size}`, { cookie });
}

/** Whether both files of a photo are in the bucket: [full, thumb]. */
async function stored(partyId: string, photoId: string): Promise<[boolean, boolean]> {
  const [full, thumb] = await Promise.all([env.PHOTOS.head(`${partyId}/${photoId}`), env.PHOTOS.head(`${partyId}/${photoId}-thumb`)]);
  return [full !== null, thumb !== null];
}

describe("photos: who may add, change and remove", () => {
  for (const phase of ["open", "locked", "over"] as const) {
    for (const actor of ["ana", "ben", "host"] as const) {
      it(`${actor === "ana" ? "the author" : actor === "ben" ? "a cook" : "the host"} can, ${phase}`, async () => {
        const w = await setup(phase);
        const cookie = w.cookies[actor];

        const first = await uploaded(w, cookie, { full: jpeg(2000, 7), thumb: jpeg(300, 8) });
        expect(await stored(w.partyId, first)).toEqual([true, true]);

        const second = await uploaded(w, cookie);
        expect(second).not.toBe(first);
        expect(await stored(w.partyId, first)).toEqual([false, false]);
        expect(await stored(w.partyId, second)).toEqual([true, true]);
        expect(photoOf(await current(w), w.ideaId)).toBe(second);

        const removed = await removePhoto(w, cookie);
        expect(removed.status).toBe(200);
        expect(photoOf(await removed.json<PartyView>(), w.ideaId)).toBeNull();
        expect(await stored(w.partyId, second)).toEqual([false, false]);
      });
    }
  }

  it("another guest gets 403 and changes nothing", async () => {
    const w = await setup();
    const photoId = await uploaded(w, w.cookies.ana);
    const put = await upload(w, w.cookies.cy, w.ideaId);
    expect(put.status).toBe(403);
    expect(await put.json()).toEqual({ error: "not_author" });
    expect((await removePhoto(w, w.cookies.cy)).status).toBe(403);
    expect(photoOf(await current(w), w.ideaId)).toBe(photoId);
    expect(await stored(w.partyId, photoId)).toEqual([true, true]);
  });

  it("a non-guest gets 404 for the upload, the removal and the photo", async () => {
    const w = await setup();
    const photoId = await uploaded(w, w.cookies.ana);
    expect((await upload(w, w.cookies.ed, w.ideaId)).status).toBe(404);
    expect((await removePhoto(w, w.cookies.ed)).status).toBe(404);
    expect((await getPhoto(w, w.cookies.ed, photoId)).status).toBe(404);
    expect((await getPhoto(w, w.cookies.ed, photoId, "/thumb")).status).toBe(404);
    expect((await getPhoto(w, "", photoId)).status).toBe(401);
    expect(photoOf(await current(w), w.ideaId)).toBe(photoId);
  });

  it("an unknown or deleted idea is 404", async () => {
    const w = await setup();
    expect((await upload(w, w.cookies.ana, "no-such-idea")).status).toBe(404);
    expect((await removePhoto(w, w.cookies.ana, "no-such-idea")).status).toBe(404);
  });

  it("the admin can remove it", async () => {
    const w = await setup("over");
    const photoId = await uploaded(w, w.cookies.ana);
    const view = await adminJson<PartyView>(`/parties/${w.partyId}/ideas/${w.ideaId}/photo`, { method: "DELETE" });
    expect(photoOf(view, w.ideaId)).toBeNull();
    expect(await stored(w.partyId, photoId)).toEqual([false, false]);
    expect((await adminRequest(`/parties/${w.partyId}/ideas/no-such-idea/photo`, { method: "DELETE" })).status).toBe(404);
  });
});

describe("photos: serving", () => {
  it("every guest gets both sizes, privately cached and never sniffed", async () => {
    const w = await setup();
    const photoId = await uploaded(w, w.cookies.ana, { full: jpeg(2000, 7), thumb: jpeg(300, 8) });
    for (const [size, length, mark] of [["", 2000, 7], ["/thumb", 300, 8]] as const) {
      const res = await getPhoto(w, w.cookies.cy, photoId, size);
      expect(res.status).toBe(200);
      expect(res.headers.get("Content-Type")).toBe("image/jpeg");
      expect(res.headers.get("Cache-Control")).toBe("private, max-age=604800, immutable");
      expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
      const bytes = new Uint8Array(await res.arrayBuffer());
      expect(bytes.length).toBe(length);
      expect(bytes[length - 1]).toBe(mark);
    }
  });

  it("a photo is only served through its own party, and only while a live dish uses it", async () => {
    const w = await setup();
    const photoId = await uploaded(w, w.cookies.ana);
    // Cy is a guest of another party too: the photo is not served through it.
    const [cy2] = await addPeople("Cy2");
    const other = await createParty({ guests: [cy2!] });
    expect((await getPhoto(w, await loginAs(cy2!), photoId, "", other.party.id)).status).toBe(404);
    expect((await getPhoto(w, w.cookies.cy, "not-a-photo")).status).toBe(404);
    expect((await getPhoto(w, w.cookies.cy, "A".repeat(22))).status).toBe(404);

    await removePhoto(w, w.cookies.ana);
    expect((await getPhoto(w, w.cookies.cy, photoId)).status).toBe(404);
  });
});

describe("photos: what is accepted", () => {
  it("refuses anything that does not start like a JPEG, whatever it says it is", async () => {
    const w = await setup();
    expect((await upload(w, w.cookies.ana, w.ideaId, { full: PNG })).status).toBe(415);
    const res = await upload(w, w.cookies.ana, w.ideaId, { thumb: PNG });
    expect(res.status).toBe(415);
    expect(await res.json()).toEqual({ error: "photo_type" });
    expect(photoOf(await current(w), w.ideaId)).toBeNull();
  });

  it("refuses files over the limits", async () => {
    const w = await setup();
    const full = await upload(w, w.cookies.ana, w.ideaId, { full: jpeg(LIMITS.photoBytes + 1) });
    expect(full.status).toBe(413);
    expect(await full.json()).toEqual({ error: "photo_too_large" });
    expect((await upload(w, w.cookies.ana, w.ideaId, { thumb: jpeg(LIMITS.thumbBytes + 1) })).status).toBe(413);
    // Exactly at the limits is fine.
    await uploaded(w, w.cookies.ana, { full: jpeg(LIMITS.photoBytes), thumb: jpeg(LIMITS.thumbBytes) });
  });

  it("needs both files", async () => {
    const w = await setup();
    expect((await upload(w, w.cookies.ana, w.ideaId, { thumb: null })).status).toBe(400);
    expect((await upload(w, w.cookies.ana, w.ideaId, { full: null })).status).toBe(400);
    expect((await upload(w, w.cookies.ana, w.ideaId, { full: new Uint8Array(0) })).status).toBe(400);
  });

  it("refuses a cross-origin upload, and one without an Origin", async () => {
    const w = await setup();
    const res = await upload(w, w.cookies.ana, w.ideaId, { headers: { Origin: "https://evil.example" } });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "bad_origin" });
    const noOrigin = await testApp.request(
      `${ORIGIN}/api/parties/${w.partyId}/ideas/${w.ideaId}/photo`,
      { method: "PUT", body: new FormData(), headers: { Cookie: w.cookies.ana } },
      env,
    );
    expect(noOrigin.status).toBe(403);
    expect(photoOf(await current(w), w.ideaId)).toBeNull();
  });

  it("takes multipart only on the photo upload, and only multipart there", async () => {
    const w = await setup();
    const form = new FormData();
    form.append("name", "Pancit");
    form.append("course", "main");
    const ideas = await testApp.request(
      `${ORIGIN}/api/parties/${w.partyId}/ideas`,
      { method: "POST", body: form, headers: { Origin: ORIGIN, Cookie: w.cookies.ana } },
      env,
    );
    expect(ideas.status).toBe(415);
    const json = await siteRequest(`/api/parties/${w.partyId}/ideas/${w.ideaId}/photo`, { method: "PUT", cookie: w.cookies.ana });
    expect(json.status).toBe(415);
    expect(await json.json()).toEqual({ error: "multipart_required" });
  });
});

describe("photos: deleting the dish", () => {
  it("deleting an idea removes its files", async () => {
    const w = await setup();
    const cookie = w.cookies.cy;
    const added = await apiJson<PartyView>(`/parties/${w.partyId}/ideas`, { method: "POST", cookie, body: { name: "Halo-halo", course: "dessert" } });
    const ideaId = added.ideas.find((idea) => idea.name === "Halo-halo")!.id;
    const own: World = { ...w, ideaId };
    const photoId = await uploaded(own, cookie);

    const res = await siteRequest(`/api/parties/${w.partyId}/ideas/${ideaId}`, { method: "DELETE", cookie });
    expect(res.status).toBe(200);
    expect(await stored(w.partyId, photoId)).toEqual([false, false]);
    expect((await getPhoto(w, cookie, photoId)).status).toBe(404);
  });

  it("the admin deleting an idea removes its files too", async () => {
    const w = await setup();
    const photoId = await uploaded(w, w.cookies.ben);
    await adminJson(`/parties/${w.partyId}/ideas/${w.ideaId}`, { method: "DELETE" });
    expect(await stored(w.partyId, photoId)).toEqual([false, false]);
  });
});
