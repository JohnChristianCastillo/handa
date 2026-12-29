import { createExecutionContext, createScheduledController, env, waitOnExecutionContext } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AdminInviteResponse, AdminPartyResponse, AdminPeopleResponse, AdminPerson, MeResponse } from "../src/shared/api";
import everydayCss from "../src/client/themes/everyday/theme.css?raw";
import { compose, EMAIL_COLOURS, sendReminders } from "../src/worker/emails";
import { emailOffToken } from "../src/worker/lib/emailToken";
import worker from "../src/worker/index";
import {
  addPeople,
  adminJson,
  adminRequest,
  apiJson,
  createParty,
  DAY,
  HOUR,
  loginAs,
  openLink,
  ORIGIN,
  siteRequest,
  testApp,
} from "./helpers";

const SECRET = "test-link-secret-that-is-only-used-in-tests";

type Sent = { to: string; from: { email: string; name: string }; subject: string; text: string; html: string; headers: Record<string, string> };

let send: ReturnType<typeof vi.fn>;
let sent: Sent[];

beforeEach(() => {
  sent = [];
  send = vi.fn(async (message: Sent) => {
    // A short pause, so two runs at once really overlap.
    await new Promise((resolve) => setTimeout(resolve, 5));
    sent.push(message);
    return { messageId: "test" };
  });
  vi.spyOn(env.EMAIL, "send").mockImplementation(send as never);
});

afterEach(() => {
  vi.restoreAllMocks();
});

let counter = 0;
function addressOf(person: AdminPerson): string {
  return `${person.id.toLowerCase().replace(/[^a-z0-9]/g, "")}@example.com`;
}

/** Connects a Google account the way the callback does, straight in PEOPLE. */
async function connect(...persons: AdminPerson[]): Promise<void> {
  for (const person of persons) {
    await env.PEOPLE.prepare("INSERT INTO google_account (person_id, sub, email, connected_at) VALUES (?, ?, ?, ?)")
      .bind(person.id, `sub-${Date.now()}-${++counter}`, addressOf(person), Date.now())
      .run();
  }
}

function invite(partyId: string, persons: AdminPerson[], again?: boolean): Promise<AdminInviteResponse> {
  return adminJson<AdminInviteResponse>(`/parties/${partyId}/emails/invite`, {
    method: "POST",
    body: { personIds: persons.map((p) => p.id), again },
  });
}

/** The next email to this person fails with this error code; everything else is sent. */
function failOnce(person: AdminPerson, code: string | undefined): void {
  let failed = false;
  send.mockImplementation(async (message: Sent) => {
    if (!failed && message.to === addressOf(person)) {
      failed = true;
      throw code ? Object.assign(new Error("failed"), { code }) : new Error("connection lost");
    }
    sent.push(message);
    return { messageId: "test" };
  });
}

/** Statements prepared on both databases: at least as many as the queries D1 counts. */
async function countQueries(run: () => Promise<unknown>): Promise<number> {
  const spies = [vi.spyOn(env.DB, "prepare"), vi.spyOn(env.PEOPLE, "prepare")];
  const before = spies.reduce((sum, spy) => sum + spy.mock.calls.length, 0);
  await run();
  return spies.reduce((sum, spy) => sum + spy.mock.calls.length, 0) - before;
}

const ids = (list: { id: string }[]) => list.map((p) => p.id).sort();
const sentTo = (person: AdminPerson) => sent.filter((message) => message.to === addressOf(person));

describe("invitation email", () => {
  it("lists who can get it, and sends only when the admin presses the button", async () => {
    const [ana, ben, cas, dee] = await addPeople("Ana", "Ben", "Cas", "Dee");
    const dee_ = await loginAs(dee!);
    await connect(ana!, ben!, dee!);
    const party = await createParty({ guests: [ana!, ben!, cas!, dee!] });
    expect(sent).toHaveLength(0); // ticking guests sends nothing
    await apiJson("/me/emails", { method: "PUT", body: { on: false }, cookie: dee_ });

    const view = await adminJson<AdminPartyResponse>(`/parties/${party.party.id}`);
    expect(ids(view.emails.toInvite)).toEqual(ids([ana!, ben!]));
    expect(ids(view.emails.notConnected)).toEqual([cas!.id]);
    expect(ids(view.emails.emailsOff)).toEqual([dee!.id]);
    expect(view.emails.canInvite).toBe(true);

    const result = await invite(party.party.id, [ana!, ben!, cas!, dee!]);
    expect(ids(result.result.sent)).toEqual(ids([ana!, ben!]));
    expect(sent.map((m) => m.to).sort()).toEqual([addressOf(ana!), addressOf(ben!)].sort());
    expect(ids(result.emails.invited)).toEqual(ids([ana!, ben!]));
    expect(result.emails.toInvite).toEqual([]);

    const message = sentTo(ana!)[0]!;
    expect(message.from).toEqual({ email: "handa@notify.johnchristiancastillo.com", name: "Handa" });
    expect(message.subject).toContain(party.party.name);
    expect(message.text).toContain(`${ORIGIN}/p/${party.party.id}`);
    expect(message.html).toContain(`${ORIGIN}/p/${party.party.id}`);
    expect(message.text).toContain("Stop these emails: ");
    expect(message.text + message.html).not.toContain("/j/");
    expect(message.html).not.toMatch(/<img/i);
    expect(message.headers["List-Unsubscribe"]).toMatch(new RegExp(`^<${ORIGIN}/email/stop\\?t=[^>]+>$`));
    expect(message.headers["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
  });

  it("never sends twice, also when pressed twice at once", async () => {
    const [ana] = await addPeople("Ana");
    await connect(ana!);
    const party = await createParty({ guests: [ana!] });
    await Promise.all([invite(party.party.id, [ana!]), invite(party.party.id, [ana!])]);
    await invite(party.party.id, [ana!]);
    expect(sentTo(ana!)).toHaveLength(1);
  });

  it("marks an unconfirmed address, lets it be tried again, and never stops the others", async () => {
    const [ana, ben, cas] = await addPeople("Ana", "Ben", "Cas");
    await connect(ana!, ben!, cas!);
    const party = await createParty({ guests: [ana!, ben!, cas!] });
    send.mockImplementation(async (message: Sent) => {
      if (message.to === addressOf(ana!)) throw Object.assign(new Error("not verified"), { code: "E_RECIPIENT_PLAN_RESTRICTED" });
      if (message.to === addressOf(ben!)) throw Object.assign(new Error("boom"), { code: "E_DAILY_LIMIT_EXCEEDED" });
      sent.push(message);
      return { messageId: "test" };
    });
    const first = await invite(party.party.id, [ana!, ben!, cas!]);
    expect(ids(first.result.notConfirmed)).toEqual([ana!.id]);
    expect(ids(first.result.failed)).toEqual([ben!.id]);
    expect(ids(first.result.sent)).toEqual([cas!.id]);
    expect(ids(first.emails.notConfirmed)).toEqual([ana!.id]);
    expect(ids(first.emails.toInvite)).toEqual(ids([ana!, ben!]));

    const { people } = await adminJson<AdminPeopleResponse>("/people");
    expect(people.find((p) => p.id === ana!.id)!.emailsUnconfirmed).toBe(true);
    expect(people.find((p) => p.id === cas!.id)!.emailsUnconfirmed).toBe(false);

    send.mockImplementation(async (message: Sent) => {
      sent.push(message);
      return { messageId: "test" };
    });
    const second = await invite(party.party.id, [ana!, ben!]);
    expect(ids(second.result.sent)).toEqual(ids([ana!, ben!]));
    const after = await adminJson<AdminPeopleResponse>("/people");
    expect(after.people.find((p) => p.id === ana!.id)!.emailsUnconfirmed).toBe(false);
  });

  it.each(["E_DELIVERY_FAILED", "E_INTERNAL_SERVER_ERROR", "E_RATE_LIMIT_EXCEEDED", "E_SOMETHING_NEW", undefined])(
    "after error %s, says it may not have arrived and sends again only when the admin decides",
    async (code) => {
      const [ana, ben] = await addPeople("Ana", "Ben");
      await connect(ana!, ben!);
      const party = await createParty({ guests: [ana!, ben!] });
      failOnce(ana!, code);
      const first = await invite(party.party.id, [ana!, ben!]);
      expect(ids(first.result.mayNotHaveArrived)).toEqual([ana!.id]);
      expect(ids(first.result.sent)).toEqual([ben!.id]);
      expect(ids(first.emails.mayNotHaveArrived)).toEqual([ana!.id]);
      expect(first.emails.toInvite).toEqual([]);

      await invite(party.party.id, [ana!]); // the normal button
      expect(sentTo(ana!)).toHaveLength(0);

      const again = await invite(party.party.id, [ana!, ben!], true);
      expect(ids(again.result.sent)).toEqual([ana!.id]);
      expect(sentTo(ana!)).toHaveLength(1);
      expect(sentTo(ben!)).toHaveLength(1);
      expect(again.emails.mayNotHaveArrived).toEqual([]);
    },
  );

  it("treats a send that stopped halfway as one that may not have arrived", async () => {
    const [ana, ben] = await addPeople("Ana", "Ben");
    await connect(ana!, ben!);
    const party = await createParty({ guests: [ana!, ben!] });
    const claim = (person: AdminPerson, sentAt: number) =>
      env.DB.prepare("INSERT INTO email_sent (party_id, person_id, kind, sent_at, status) VALUES (?, ?, 'invite', ?, 'sending')")
        .bind(party.party.id, person.id, sentAt)
        .run();
    await claim(ana!, Date.now() - HOUR);
    await claim(ben!, Date.now()); // still being sent
    const view = await adminJson<AdminPartyResponse>(`/parties/${party.party.id}`);
    expect(ids(view.emails.mayNotHaveArrived)).toEqual([ana!.id]);
    const again = await invite(party.party.id, [ana!, ben!], true);
    expect(ids(again.result.sent)).toEqual([ana!.id]);
  });

  it("uses the same small number of database queries for 20 guests as for 1", async () => {
    const people = await addPeople(...Array.from({ length: 21 }, (_, i) => `Guest ${i}`));
    await connect(...people);
    const one = await createParty({ guests: people.slice(0, 1) });
    const twenty = await createParty({ guests: people.slice(1) });
    const forOne = await countQueries(() => invite(one.party.id, people.slice(0, 1)));
    const forTwenty = await countQueries(() => invite(twenty.party.id, people.slice(1)));
    expect(sent).toHaveLength(21);
    expect(forTwenty).toBe(forOne);
    expect(forTwenty).toBeLessThanOrEqual(30);
  });

  it("is refused once the party has started", async () => {
    const [ana] = await addPeople("Ana");
    await connect(ana!);
    const party = await createParty({ guests: [ana!], startsAt: Date.now() - HOUR, lockAt: Date.now() - 2 * HOUR });
    const res = await adminRequest(`/parties/${party.party.id}/emails/invite`, { method: "POST", body: { personIds: [ana!.id] } });
    expect(res.status).toBe(409);
    expect(sent).toHaveLength(0);
  });
});

describe("lock reminder", () => {
  async function invitedParty(lockIn: number) {
    const [ana, ben, cas] = await addPeople("Ana", "Ben", "Cas");
    const anaCookie = await loginAs(ana!);
    await connect(ana!, ben!, cas!);
    const now = Date.now();
    const party = await createParty({ guests: [ana!, ben!, cas!], startsAt: now + 3 * DAY, lockAt: now + lockIn });
    await invite(party.party.id, [ana!, ben!]); // Cas was never sent the invitation
    sent = [];
    return { party, ana: ana!, ben: ben!, cas: cas!, anaCookie };
  }

  it("goes once to invited guests in the 24 hours before the lock, also when the cron runs twice at once", async () => {
    const { party, ana, ben, cas } = await invitedParty(12 * HOUR);
    const p = `/parties/${party.party.id}`;
    const dish = await adminJson<AdminPartyResponse>(`${p}/ideas`, {
      method: "POST",
      body: { name: "Chicken adobo", course: "main", note: null, suggestedBy: ana.id, claim: true },
    });
    await adminJson(`${p}/ideas`, { method: "POST", body: { name: "Leche flan", course: "dessert", note: null, suggestedBy: ben.id, claim: false } });
    expect(dish.ideas).toHaveLength(1);

    const now = Date.now();
    await Promise.all([sendReminders(env, now), sendReminders(env, now)]);
    await sendReminders(env, now + HOUR);
    expect(sentTo(ana)).toHaveLength(1);
    expect(sentTo(ben)).toHaveLength(1);
    expect(sentTo(cas)).toHaveLength(0);
    expect(sentTo(ana)[0]!.text).toContain("You are making Chicken adobo.");
    expect(sentTo(ana)[0]!.text).toContain("1 dish still needs a cook.");
    expect(sentTo(ben)[0]!.text).toContain("You are not making anything yet.");
  });

  it("runs from the Worker's scheduled handler", async () => {
    const { ana } = await invitedParty(2 * HOUR);
    const ctx = createExecutionContext();
    await worker.scheduled(createScheduledController({ scheduledTime: new Date(), cron: "0 * * * *" }), env, ctx);
    await waitOnExecutionContext(ctx);
    expect(sentTo(ana)).toHaveLength(1);
  });

  it("waits until the lock is 24 hours away, follows a moved lock, and never sends twice", async () => {
    const { party, ana } = await invitedParty(30 * HOUR);
    await sendReminders(env, Date.now());
    expect(sentTo(ana)).toHaveLength(0);
    await adminJson(`/parties/${party.party.id}`, { method: "PATCH", body: { lockAt: Date.now() + 10 * HOUR } });
    await sendReminders(env, Date.now());
    expect(sentTo(ana)).toHaveLength(1);
    await adminJson(`/parties/${party.party.id}`, { method: "PATCH", body: { lockAt: Date.now() + 5 * HOUR } });
    await sendReminders(env, Date.now());
    expect(sentTo(ana)).toHaveLength(1);
  });

  it.each(["E_DELIVERY_FAILED", undefined])("is not tried again after error %s, because it may have gone out", async (code) => {
    const { ana, ben } = await invitedParty(12 * HOUR);
    failOnce(ana, code);
    const now = Date.now();
    await sendReminders(env, now);
    await sendReminders(env, now + HOUR);
    await sendReminders(env, now + 2 * HOUR);
    expect(sentTo(ana)).toHaveLength(0);
    expect(sentTo(ben)).toHaveLength(1);
  });

  it.each(["E_DAILY_LIMIT_EXCEEDED", "E_RECIPIENT_PLAN_RESTRICTED"])("is tried again after %s, which means it was not sent", async (code) => {
    const { ana } = await invitedParty(12 * HOUR);
    failOnce(ana, code);
    const now = Date.now();
    await sendReminders(env, now);
    expect(sentTo(ana)).toHaveLength(0);
    await sendReminders(env, now + HOUR);
    await sendReminders(env, now + 2 * HOUR);
    expect(sentTo(ana)).toHaveLength(1);
  });

  it.each([
    ["today", "2026-12-30T09:00:00Z", "2026-12-30T22:30:00Z"], // 10:00, lock 23:30 the same day
    ["tomorrow", "2026-12-29T22:45:00Z", "2026-12-30T22:30:00Z"], // 23:45 the day before
    ["today", "2026-12-29T23:15:00Z", "2026-12-30T22:30:00Z"], // 00:15 in Brussels, still the 29th in UTC
    ["tomorrow", "2026-07-10T21:30:00Z", "2026-07-10T22:30:00Z"], // summer: 23:30, lock 00:30
  ])("says the dishes lock %s by the day in Brussels (sent %s, lock %s)", (word, sentAt, lock) => {
    const lockAt = Date.parse(lock);
    const now = Date.parse(sentAt);
    const message = compose({
      kind: "reminder",
      site: ORIGIN,
      name: "Ana",
      host: "John",
      personId: "ana",
      stopToken: "token",
      now,
      view: { party: { id: "p", name: "Dinner", startsAt: lockAt + DAY, lockAt, theme: "everyday" }, guests: [], ideas: [], shopping: [], now },
    });
    expect(message.subject).toBe(`Dinner: dishes lock ${word}`);
  });

  it("is never sent once the lock has passed", async () => {
    const { party, ana } = await invitedParty(12 * HOUR);
    await adminJson(`/parties/${party.party.id}`, { method: "PATCH", body: { lockAt: Date.now() - HOUR } });
    await sendReminders(env, Date.now());
    expect(sentTo(ana)).toHaveLength(0);
  });

  it("skips people who switched emails off or are no longer connected", async () => {
    const { ben, anaCookie } = await invitedParty(12 * HOUR);
    await apiJson("/me/emails", { method: "PUT", body: { on: false }, cookie: anaCookie });
    await env.PEOPLE.prepare("DELETE FROM google_account WHERE person_id = ?").bind(ben.id).run();
    await sendReminders(env, Date.now());
    expect(sent).toHaveLength(0);
  });
});

describe("switching emails off", () => {
  it("works from Your account and shows there", async () => {
    const [ana] = await addPeople("Ana");
    const cookie = await loginAs(ana!);
    await connect(ana!);
    expect((await apiJson<MeResponse>("/me", { cookie })).emails.on).toBe(true);
    await apiJson("/me/emails", { method: "PUT", body: { on: false }, cookie });
    expect((await apiJson<MeResponse>("/me", { cookie })).emails.on).toBe(false);
    await apiJson("/me/emails", { method: "PUT", body: { on: true }, cookie });
    expect((await apiJson<MeResponse>("/me", { cookie })).emails.on).toBe(true);
  });

  it("works with the page's button, and only the button changes something", async () => {
    const [ana] = await addPeople("Ana");
    const cookie = await loginAs(ana!);
    await connect(ana!);
    const token = await emailOffToken(SECRET, ana!.id);

    const opened = await testApp.request(`${ORIGIN}/email/stop?t=${encodeURIComponent(token)}`, { redirect: "manual" }, env);
    expect(opened.status).toBe(303);
    expect(opened.headers.get("Location")).toBe(`/stop-emails?t=${encodeURIComponent(token)}`);
    expect((await apiJson<MeResponse>("/me", { cookie })).emails.on).toBe(true);

    const res = await siteRequest("/api/email-off", { method: "POST", body: { token } });
    expect(res.status).toBe(204);
    expect((await apiJson<MeResponse>("/me", { cookie })).emails.on).toBe(false);
  });

  it("works with one click from the mail program (List-Unsubscribe-Post)", async () => {
    const [ana] = await addPeople("Ana");
    const cookie = await loginAs(ana!);
    const token = await emailOffToken(SECRET, ana!.id);
    const res = await testApp.request(
      `${ORIGIN}/email/stop?t=${encodeURIComponent(token)}`,
      { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: "List-Unsubscribe=One-Click" },
      env,
    );
    expect(res.status).toBe(200);
    expect((await apiJson<MeResponse>("/me", { cookie })).emails.on).toBe(false);
  });

  it("refuses a forged or changed token", async () => {
    const [ana, ben] = await addPeople("Ana", "Ben");
    const token = await emailOffToken(SECRET, ana!.id);
    const signature = token.split(".")[1]!;
    const forged = `${ben!.id}.${signature}`;
    // Always a different first character: a fixed one is sometimes what was there already.
    const changed = `${ana!.id}.${signature.startsWith("A") ? "B" : "A"}${signature.slice(1)}`;
    for (const bad of [forged, changed, "nonsense", (await emailOffToken("another-secret-that-is-long-enough-123", ben!.id))]) {
      expect((await siteRequest("/api/email-off", { method: "POST", body: { token: bad } })).status).toBe(400);
    }
    const cookie = await loginAs(ben!);
    expect((await apiJson<MeResponse>("/me", { cookie })).emails.on).toBe(true);
  });

  it("cannot log anyone in", async () => {
    const [ana] = await addPeople("Ana");
    const token = await emailOffToken(SECRET, ana!.id);
    const res = await openLink(encodeURIComponent(token));
    expect(res.headers.get("Set-Cookie") ?? "").not.toContain("handa");
    expect(res.headers.get("Location")).not.toMatch(/^\/(p\/|$)/);
    const asCookie = await siteRequest("/api/me", { cookie: `__Host-handa=${token}` });
    expect(asCookie.status).toBe(401);
    const asPart = await siteRequest("/api/me", { cookie: `__Host-handa=${token.split(".")[1]}` });
    expect(asPart.status).toBe(401);
  });
});

describe("email look", () => {
  it("uses the Everyday theme's button and ink colours", () => {
    const token = (name: string) => new RegExp(`--hd-${name}:\\s*([^;]+);`).exec(everydayCss)?.[1]?.trim().toLowerCase();
    expect(EMAIL_COLOURS).toEqual({ primary: token("primary"), primaryInk: token("primary-ink"), ink: token("ink") });
  });
});
