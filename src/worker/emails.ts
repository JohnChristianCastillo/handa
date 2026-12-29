// Party emails: the invitation the admin sends, and one reminder in the 24 hours
// before the lock (hourly cron). Sent through Cloudflare Email Sending to
// addresses their owners confirmed (see addresses.ts). No link in an email logs anyone
// in: the button opens the party page, which asks for a login as usual.

import type { AdminPartyEmails, Idea, PartyView, PersonRef } from "../shared/api";
import { unconfirmedAddresses } from "./addresses";
import { emailOffToken } from "./lib/emailToken";
import { linkSecret } from "./lib/links";
import * as emails from "./store/emails";
import type { EmailKind, FinalStatus } from "./store/emails";
import * as parties from "./store/parties";
import * as people from "./store/people";

const SENDER = { email: "handa@notify.johnchristiancastillo.com", name: "Handa" };
const TIME_ZONE = "Europe/Brussels";

// Emails cannot read the app's theme files; these are the Everyday theme's
// --hd-primary, --hd-primary-ink and --hd-ink values (a test keeps them equal).
export const EMAIL_COLOURS = { primary: "#b3271b", primaryInk: "#ffffff", ink: "#17301f" };
const BUTTON = EMAIL_COLOURS.primary;
const ON_BUTTON = EMAIL_COLOURS.primaryInk;
const INK = EMAIL_COLOURS.ink;

const dayFormat = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: TIME_ZONE });
const yearFormat = new Intl.DateTimeFormat("en-GB", { year: "numeric", timeZone: TIME_ZONE });
const timeFormat = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: TIME_ZONE });

/** "Friday 25 December at 18:00", with the year when it is not this year. Same wording as the app. */
export function formatWhen(ms: number, now: number): string {
  const date = new Date(ms);
  const year = yearFormat.format(date);
  const day = dayFormat.format(date).replace(",", "") + (year === yearFormat.format(new Date(now)) ? "" : ` ${year}`);
  return `${day} at ${timeFormat.format(date)}`;
}

const dateFormat = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", timeZone: TIME_ZONE });

/** Whether two moments fall on the same calendar day in Brussels. */
function sameDay(a: number, b: number): boolean {
  return dateFormat.format(new Date(a)) === dateFormat.format(new Date(b));
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

/** "A", "A and B", "A, B and C". */
function joinList(items: readonly string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}

export interface Composed {
  subject: string;
  text: string;
  html: string;
  stopUrl: string;
}

interface ComposeInput {
  kind: EmailKind;
  site: string;
  /** The person's name, the host's name. */
  name: string;
  host: string;
  view: PartyView;
  personId: string;
  stopToken: string;
  now: number;
}

/** The email's subject, plain text and simple HTML. The paragraphs are the same in both. */
export function compose({ kind, site, name, host, view, personId, stopToken, now }: ComposeInput): Composed {
  const { party, ideas } = view;
  const partyUrl = `${site}/p/${encodeURIComponent(party.id)}`;
  const stopUrl = `${site}/stop-emails?t=${encodeURIComponent(stopToken)}`;
  const when = formatWhen(party.startsAt, now);
  const lock = formatWhen(party.lockAt, now);

  let subject: string;
  let paragraphs: string[];
  if (kind === "invite") {
    subject = `You’re invited: ${party.name}`;
    paragraphs = [
      `Hi ${name},`,
      `${host} invited you to ${party.name} on ${when}.`,
      `Add dish ideas and take the ones you’ll make. Dishes lock on ${lock}.`,
    ];
  } else {
    const mine = ideas.filter((idea: Idea) => idea.cooks.some((cook) => cook.id === personId)).map((idea) => idea.name);
    const open = ideas.filter((idea) => idea.cooks.length === 0).length;
    // Sent within 24 hours of the lock, so the lock is today or tomorrow.
    subject = `${party.name}: dishes lock ${sameDay(party.lockAt, now) ? "today" : "tomorrow"}`;
    paragraphs = [
      `Hi ${name},`,
      `Dishes for ${party.name} lock on ${lock}. After that, ask ${host} if something changes.`,
      mine.length > 0 ? `You are making ${joinList(mine)}.` : "You are not making anything yet.",
      open === 0 ? "Every dish has a cook." : open === 1 ? "1 dish still needs a cook." : `${open} dishes still need a cook.`,
      `The party is on ${when}.`,
    ];
  }
  const footer = "You get these emails because you connected Google to Handa.";

  const text = [...paragraphs, `Open the party: ${partyUrl}`, "", footer, `Stop these emails: ${stopUrl}`].join("\n\n").replace(/\n{3,}/g, "\n\n");

  const p = (content: string, style = "") => `<p style="margin:0 0 16px;${style}">${content}</p>`;
  const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;padding:0;background:#ffffff;">
<div style="max-width:560px;margin:0 auto;padding:24px 16px;font-family:system-ui,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:16px;line-height:1.5;color:${INK};">
<h1 style="margin:0 0 20px;font-size:24px;line-height:1.25;">${escapeHtml(party.name)}</h1>
${paragraphs.map((line) => p(escapeHtml(line))).join("\n")}
<p style="margin:24px 0;"><a href="${escapeHtml(partyUrl)}" style="display:inline-block;padding:12px 20px;border-radius:10px;background:${BUTTON};color:${ON_BUTTON};font-weight:700;text-decoration:none;">Open the party</a></p>
${p(escapeHtml(footer), "font-size:14px;")}
${p(`<a href="${escapeHtml(stopUrl)}" style="color:${INK};">Stop these emails</a>`, "font-size:14px;")}
</div>
</body></html>`;

  return { subject, text, html, stopUrl };
}

/** The address is not a confirmed destination: not sent, and the admin can fix it. */
const NOT_CONFIRMED = new Set(["E_RECIPIENT_PLAN_RESTRICTED", "E_RECIPIENT_NOT_ALLOWED"]);

/**
 * Errors that Email Sending documents as refused before sending, so trying
 * again can never send the same email twice. Header errors (E_HEADER_...) too.
 */
const NOT_SENT = new Set([
  "E_VALIDATION_ERROR",
  "E_FIELD_MISSING",
  "E_TOO_MANY_RECIPIENTS",
  "E_TOO_MANY_ATTACHMENTS",
  "E_CONTENT_TOO_LARGE",
  "E_SENDER_NOT_VERIFIED",
  "E_SENDER_DOMAIN_NOT_AVAILABLE",
  "E_SENDER_DOMAIN_NOT_CONFIGURED",
  "E_EMAIL_SENDING_NOT_READY",
  "E_RECIPIENT_SUPPRESSED",
  "E_ACCOUNT_SUSPENDED",
  "E_DAILY_LIMIT_EXCEEDED",
]);

/**
 * What an error from the send call means. Everything not documented as "not
 * sent" (E_DELIVERY_FAILED, E_INTERNAL_SERVER_ERROR, E_RATE_LIMIT_EXCEEDED, a
 * lost connection, an error without a code) may have gone out, so it is "unknown".
 */
function classify(code: string): FinalStatus {
  if (NOT_CONFIRMED.has(code)) return "not_confirmed";
  if (NOT_SENT.has(code) || code.startsWith("E_HEADER_")) return "failed";
  return "unknown";
}

/** Hands one email to Cloudflare. Never throws; logs the error code only, never the address. */
async function deliver(env: Env, to: string, name: string, message: Composed): Promise<FinalStatus> {
  if (env.ENVIRONMENT !== "production") {
    // Development: nothing is sent; the text is printed instead (with the name, not the address).
    console.log(`Email to ${name} (not sent in development)\nSubject: ${message.subject}\n\n${message.text}`);
    return "sent";
  }
  const oneClick = `${env.SITE_URL}/email/stop?t=${encodeURIComponent(new URL(message.stopUrl).searchParams.get("t") ?? "")}`;
  try {
    await env.EMAIL.send({
      from: SENDER,
      to,
      subject: message.subject,
      text: message.text,
      html: message.html,
      headers: { "List-Unsubscribe": `<${oneClick}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
    });
    return "sent";
  } catch (error) {
    const code = typeof error === "object" && error !== null && "code" in error ? String(error.code) : "";
    const status = classify(code);
    if (status !== "not_confirmed") console.error("Email not sent", status, code || "no code");
    return status;
  }
}

interface Recipient {
  person: PersonRef;
  email: string;
}

/**
 * Claims, sends and records one kind of email to these people of one party.
 * Returns how each went; people already claimed by someone else are left out.
 * One person's problem never stops the others. Two queries, whatever the
 * number of people. If the Worker stops halfway, the claimed rows stay
 * "sending" and later count as "may not have arrived".
 */
async function sendAll(
  env: Env,
  kind: EmailKind,
  view: PartyView,
  recipients: Recipient[],
  host: string,
  now: number,
  again = false,
): Promise<Map<string, FinalStatus>> {
  const outcomes = new Map<string, FinalStatus>();
  const secret = linkSecret(env);
  if (!secret || recipients.length === 0) return outcomes;
  const partyId = view.party.id;
  const claimed = await emails.claimEmails(env.DB, partyId, recipients.map((r) => r.person.id), kind, now, again);
  try {
    for (const { person, email } of recipients) {
      if (!claimed.has(person.id)) continue;
      let message: Composed;
      try {
        const stopToken = await emailOffToken(secret, person.id);
        message = compose({ kind, site: env.SITE_URL, name: person.name, host, view, personId: person.id, stopToken, now });
      } catch (error) {
        console.error("Email could not be written", error instanceof Error ? error.name : "unknown");
        outcomes.set(person.id, "failed"); // never handed to Cloudflare
        continue;
      }
      outcomes.set(person.id, await deliver(env, email, person.name, message));
    }
  } finally {
    await emails.finishEmails(env.DB, partyId, kind, outcomes);
  }
  return outcomes;
}

async function hostName(env: Env): Promise<string> {
  return (await people.getHost(env.PEOPLE))?.name ?? "The host";
}

/** Guests who could get an email: connected, emails on. With their addresses. */
async function reachable(env: Env, guests: PersonRef[]): Promise<{ recipients: Map<string, Recipient>; notConnected: PersonRef[]; off: PersonRef[] }> {
  const ids = guests.map((guest) => guest.id);
  const [addresses, off] = await Promise.all([people.googleEmailsOf(env.PEOPLE, ids), emails.emailsOff(env.DB, ids)]);
  const recipients = new Map<string, Recipient>();
  const notConnected: PersonRef[] = [];
  const offList: PersonRef[] = [];
  for (const guest of guests) {
    const email = addresses.get(guest.id);
    if (!email) notConnected.push(guest);
    else if (off.has(guest.id)) offList.push(guest);
    else recipients.set(guest.id, { person: guest, email });
  }
  return { recipients, notConnected, off: offList };
}

/** What the admin page shows in "Invitation email". */
export async function invitePlan(env: Env, view: PartyView, now: number): Promise<AdminPartyEmails> {
  const [{ recipients, notConnected, off }, rows] = await Promise.all([
    reachable(env, view.guests),
    emails.partyEmails(env.DB, view.party.id),
  ]);
  const plan: AdminPartyEmails = {
    toInvite: [],
    invited: [],
    mayNotHaveArrived: [],
    notConfirmed: [],
    waiting: [],
    notConnected,
    emailsOff: off,
    canInvite: now < view.party.startsAt,
  };
  const unconfirmed = await unconfirmedAddresses(env, [...recipients.values()].map(({ email }) => email));
  for (const { person, email } of recipients.values()) {
    const row = rows.invite.get(person.id);
    if (unconfirmed && emails.mayTry(row)) {
      // Cloudflare's list says who can get it, so the last try no longer matters.
      (unconfirmed.has(email) ? plan.waiting : plan.toInvite).push(person);
      continue;
    }
    if (emails.mayTry(row)) plan.toInvite.push(person);
    else if (emails.mayNotHaveArrived(row, now)) plan.mayNotHaveArrived.push(person);
    else plan.invited.push(person);
    if (row?.status === "not_confirmed") plan.notConfirmed.push(person);
  }
  return plan;
}

export interface InviteResult {
  sent: PersonRef[];
  notConfirmed: PersonRef[];
  failed: PersonRef[];
  mayNotHaveArrived: PersonRef[];
}

const RESULT_LIST: Record<FinalStatus, keyof InviteResult> = {
  sent: "sent",
  not_confirmed: "notConfirmed",
  failed: "failed",
  unknown: "mayNotHaveArrived",
};

/**
 * Sends the invitation to the people the admin saw on the button, as far as
 * they can still get it. With `again` ("Send again") also to people whose
 * invitation may not have arrived.
 */
export async function sendInvitations(env: Env, view: PartyView, personIds: readonly string[], now: number, again = false): Promise<InviteResult> {
  const result: InviteResult = { sent: [], notConfirmed: [], failed: [], mayNotHaveArrived: [] };
  if (now >= view.party.startsAt) return result;
  const [{ recipients }, host] = await Promise.all([reachable(env, view.guests), hostName(env)]);
  const chosen = [...new Set(personIds)].flatMap((id) => recipients.get(id) ?? []);
  const outcomes = await sendAll(env, "invite", view, chosen, host, now, again);
  for (const { person } of chosen) {
    const status = outcomes.get(person.id);
    if (status) result[RESULT_LIST[status]].push(person);
  }
  return result;
}

/**
 * The hourly cron: one reminder per person and party in the 24 hours before
 * the lock, only to guests who were sent the invitation. Running twice at once
 * sends nothing twice, because each email is claimed first. A reminder that may
 * have gone out is never tried again.
 */
export async function sendReminders(env: Env, now: number): Promise<void> {
  const partyIds = await emails.partiesLockingSoon(env.DB, now);
  if (partyIds.length === 0) return;
  const host = await hostName(env);
  for (const partyId of partyIds) {
    try {
      const view = await parties.partyView(env, partyId, now);
      if (!view || view.party.lockAt <= now) continue;
      const [{ recipients }, rows] = await Promise.all([reachable(env, view.guests), emails.partyEmails(env.DB, partyId)]);
      const due = [...recipients.values()].filter(
        ({ person }) => rows.invite.get(person.id)?.status === "sent" && emails.mayTry(rows.reminder.get(person.id)),
      );
      await sendAll(env, "reminder", view, due, host, now);
    } catch (error) {
      console.error("Reminders failed for a party", error instanceof Error ? error.name : "unknown");
    }
  }
}
