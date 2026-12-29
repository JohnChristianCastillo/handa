import { useState, type FormEvent } from "react";
import { Link, useParams } from "react-router";
import type {
  AdminInviteResponse,
  AdminPartyEmails,
  AdminPartyResponse,
  AdminPeopleResponse,
  AdminPerson,
  Idea,
  PersonRef,
  ShoppingItem,
} from "../../shared/api";
import { LIMITS, type Course } from "../../shared/rules";
import { joinList, t } from "../i18n";
import { api, apiPath } from "../lib/api";
import { errorMessage } from "../lib/errors";
import { ideasByCourse } from "../lib/party";
import { deleteIngredientsText, dishIngredients, ingredientNames, itemLine, splitItems } from "../lib/shopping";
import { useApiData } from "../lib/useApiData";
import { useFormKey } from "../lib/useFormKey";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { CheckboxField, SelectField, TextAreaField, TextField } from "../components/Field";
import { LoadError } from "../components/LoadError";
import { useToast } from "../components/Toast";
import { COURSE_OPTIONS } from "../pages/IdeaForm";
import { Loading } from "../pages/Shell";
import { ItemForm, type ItemValues } from "../pages/ShoppingList";
import { AdminShell } from "./AdminShell";
import { PartyForm, type PartyValues } from "./PartyForm";

/** `/admin/parties/:partyId`: details, guests, and every idea with its cooks. */
export function PartyAdminPage() {
  const { partyId = "" } = useParams();
  const party = useApiData<AdminPartyResponse>(apiPath`/api/admin/parties/${partyId}`);
  const people = useApiData<AdminPeopleResponse>("/api/admin/people");

  let content;
  if (party.state.status === "error") content = <LoadError message={errorMessage(party.state.error)} />;
  else if (people.state.status === "error") content = <LoadError message={errorMessage(people.state.error)} />;
  else if (party.state.status === "loading" || people.state.status === "loading") content = <Loading />;
  else {
    content = <PartyAdmin view={party.state.data} people={people.state.data.people} setView={party.setData} reload={party.reload} />;
  }
  return (
    <AdminShell>
      <p className="on-ground">
        <Link to="/admin">{t("adminParty.back")}</Link>
      </p>
      {content}
    </AdminShell>
  );
}

interface PartyAdminProps {
  view: AdminPartyResponse;
  people: AdminPerson[];
  setView: (view: AdminPartyResponse) => void;
  reload: () => Promise<void>;
}

function PartyAdmin({ view, people, setView, reload }: PartyAdminProps) {
  const { party, guests, ideas, shopping } = view;
  const toast = useToast();
  const base = apiPath`/api/admin/parties/${party.id}`;
  const [deleting, setDeleting] = useState<Idea | null>(null);
  const [lastDeleting, setLastDeleting] = useState<Idea | null>(null);
  const [removingPhoto, setRemovingPhoto] = useState<Idea | null>(null);
  const [lastRemovingPhoto, setLastRemovingPhoto] = useState<Idea | null>(null);
  const [removingRecipe, setRemovingRecipe] = useState<Idea | null>(null);
  const [lastRemovingRecipe, setLastRemovingRecipe] = useState<Idea | null>(null);
  const [deletingItem, setDeletingItem] = useState<ShoppingItem | null>(null);
  const [lastDeletingItem, setLastDeletingItem] = useState<ShoppingItem | null>(null);
  const [busy, setBusy] = useState(false);

  /** Runs a write and shows the new state; on failure says why and loads the current state. */
  async function write(path: string, method: "POST" | "PATCH" | "PUT" | "DELETE", body?: unknown, done?: string): Promise<string | null> {
    setBusy(true);
    try {
      setView(await api<AdminPartyResponse>(path, { method, body }));
      if (done) toast(done);
      return null;
    } catch (error) {
      void reload();
      return errorMessage(error);
    } finally {
      setBusy(false);
    }
  }

  async function act(path: string, method: "PUT" | "DELETE") {
    const error = await write(path, method, method === "PUT" ? {} : undefined);
    if (error) toast(error, "error");
  }

  async function sendInvites(personIds: string[], again = false) {
    setBusy(true);
    try {
      const { result, ...next } = await api<AdminInviteResponse>(`${base}/emails/invite`, { method: "POST", body: { personIds, again } });
      setView(next);
      const names = (list: PersonRef[]) => joinList(list.map((person) => person.name));
      if (result.sent.length > 0) toast(t("adminParty.emailSent", { names: names(result.sent) }));
      if (result.notConfirmed.length > 0) toast(t("adminParty.emailResultNotConfirmed", { names: names(result.notConfirmed) }), "error");
      if (result.mayNotHaveArrived.length > 0) toast(t("adminParty.emailResultUnknown", { names: names(result.mayNotHaveArrived) }), "error");
      if (result.failed.length > 0) toast(t("adminParty.emailResultFailed", { names: names(result.failed) }), "error");
    } catch (error) {
      void reload();
      toast(errorMessage(error), "error");
    } finally {
      setBusy(false);
    }
  }

  const detailsForm = useFormKey(`${party.startsAt}-${party.lockAt}-${party.name}-${party.theme}`);
  const savePartyDetails = async (values: PartyValues) => {
    const error = await write(base, "PATCH", values, t("partyForm.saved"));
    if (error === null) detailsForm.onSaved();
    return error;
  };
  const ideaPath = (ideaId: string) => `${base}/ideas/${encodeURIComponent(ideaId)}`;
  const cookPath = (ideaId: string, personId: string) => `${ideaPath(ideaId)}/cooks/${encodeURIComponent(personId)}`;
  const itemPath = (itemId: string, part = "") => `${base}/shopping/${encodeURIComponent(itemId)}${part}`;
  const sections = splitItems(shopping, ideas);
  const listed = [...sections.toBuy, ...sections.waiting].flatMap((group) => group.items).concat(sections.gotIt);
  const deletingIngredients = lastDeleting ? dishIngredients(shopping, lastDeleting.id).items : [];

  return (
    <>
      <h1 className="hd-title on-ground">{party.name}</h1>

      <section className="hd-admin-section" onInput={detailsForm.onInput}>
        <h2 className="hd-heading on-ground">{t("adminParty.detailsTitle")}</h2>
        <PartyForm key={detailsForm.key} party={party} submitLabel={t("common.save")} onSubmit={savePartyDetails} />
      </section>

      <section className="hd-admin-section">
        <h2 className="hd-heading on-ground">{t("adminParty.guestsTitle")}</h2>
        <GuestForm
          key={guests.map((guest) => guest.id).join()}
          people={people}
          guests={guests}
          busy={busy}
          onSave={(personIds) => write(`${base}/guests`, "PUT", { personIds }, t("adminParty.guestsSaved"))}
        />
      </section>

      <section className="hd-admin-section">
        <h2 className="hd-heading on-ground">{t("adminParty.emailsTitle")}</h2>
        <InviteEmails emails={view.emails} busy={busy} onSend={(personIds, again) => void sendInvites(personIds, again)} />
      </section>

      <section className="hd-admin-section">
        <h2 className="hd-heading on-ground">{t("adminParty.ideasTitle")}</h2>
        {ideas.length === 0 ? <p className="on-ground">{t("adminParty.noIdeas")}</p> : null}
        {ideasByCourse(ideas)
          .filter(([, list]) => list.length > 0)
          .map(([course, list]) => (
            <div key={course} className="hd-admin-group">
              <h3 className="hd-subheading on-ground">{t(`course.${course}`)}</h3>
              <ul className="hd-admin-list">
                {list.map((idea) => (
                  <AdminIdea
                    key={idea.id}
                    idea={idea}
                    guests={guests}
                    busy={busy}
                    onClaim={(personId) => act(cookPath(idea.id, personId), "PUT")}
                    onRemoveCook={(personId) => act(cookPath(idea.id, personId), "DELETE")}
                    onDelete={() => {
                      setDeleting(idea);
                      setLastDeleting(idea);
                    }}
                    onRemovePhoto={() => {
                      setRemovingPhoto(idea);
                      setLastRemovingPhoto(idea);
                    }}
                    onRemoveRecipe={() => {
                      setRemovingRecipe(idea);
                      setLastRemovingRecipe(idea);
                    }}
                  />
                ))}
              </ul>
            </div>
          ))}
      </section>

      <section className="hd-admin-section">
        <h2 className="hd-heading on-ground">{t("adminParty.addIdeaTitle")}</h2>
        {guests.length === 0 ? (
          <p className="on-ground">{t("adminParty.noGuests")}</p>
        ) : (
          <AdminIdeaForm guests={guests} busy={busy} onAdd={(body) => write(`${base}/ideas`, "POST", body, t("idea.added", { name: body.name }))} />
        )}
      </section>

      <section className="hd-admin-section">
        <h2 className="hd-heading on-ground">{t("adminParty.shoppingTitle")}</h2>
        {shopping.length === 0 ? <p className="on-ground">{t("adminParty.noItems")}</p> : null}
        <ul className="hd-admin-list">
          {listed.map((item) => (
            <li key={item.id} className="hd-panel hd-admin-idea">
              <h3 className="hd-dish-name">
                {item.name}
                {item.amount ? `, ${item.amount}` : ""}
              </h3>
              <p className="hd-dish-note">{itemLine(item, "", true)}</p>
              {!item.boughtBy && item.gettingBy ? <p>{t("adminParty.gettingBy", { name: item.gettingBy.name })}</p> : null}
              <div className="hd-dish-actions">
                <button
                  type="button"
                  className="hd-btn hd-btn--text"
                  disabled={busy}
                  onClick={() => act(itemPath(item.id, "/bought"), item.boughtBy ? "DELETE" : "PUT")}
                >
                  {item.boughtBy ? t("adminParty.markNotBought") : t("adminParty.markBought")}
                </button>
                {!item.boughtBy && item.gettingBy ? (
                  <button type="button" className="hd-btn hd-btn--text" disabled={busy} onClick={() => act(itemPath(item.id, "/getting"), "DELETE")}>
                    {t("adminParty.clearGetting", { name: item.gettingBy.name })}
                  </button>
                ) : null}
                <button
                  type="button"
                  className="hd-btn hd-btn--text hd-danger-text"
                  disabled={busy}
                  onClick={() => {
                    setDeletingItem(item);
                    setLastDeletingItem(item);
                  }}
                >
                  {t("adminParty.deleteItem")}
                </button>
              </div>
            </li>
          ))}
        </ul>
        <h3 className="hd-subheading on-ground">{t("adminParty.addItemTitle")}</h3>
        <p className="on-ground">{t("adminParty.addsAsYou")}</p>
        <ItemForm
          ideas={ideas}
          names={ingredientNames(shopping)}
          initial={{ name: "", amount: "", dishId: "" }}
          layout="row"
          submitLabel={t("shopping.add")}
          onSubmit={(values: ItemValues) => write(`${base}/shopping`, "POST", values, t("shopping.added", { name: values.name }))}
        />
      </section>

      <ConfirmDialog
        open={deletingItem !== null}
        title={t("shopping.deleteTitle", { name: lastDeletingItem?.name ?? "" })}
        confirmLabel={t("shopping.delete")}
        danger
        busy={busy}
        onClose={() => setDeletingItem(null)}
        onConfirm={() => {
          if (!deletingItem) return;
          void act(itemPath(deletingItem.id), "DELETE").then(() => setDeletingItem(null));
        }}
      >
        <p>{t("shopping.deleteBody")}</p>
      </ConfirmDialog>

      <ConfirmDialog
        open={deleting !== null}
        title={t("confirm.deleteTitle", { name: lastDeleting?.name ?? "" })}
        confirmLabel={t("party.delete")}
        danger
        busy={busy}
        onClose={() => setDeleting(null)}
        onConfirm={() => {
          if (!deleting) return;
          void act(ideaPath(deleting.id), "DELETE").then(() => setDeleting(null));
        }}
      >
        <p>{t("confirm.delete")}</p>
        {deletingIngredients.length > 0 ? <p>{deleteIngredientsText(deletingIngredients)}</p> : null}
      </ConfirmDialog>

      <ConfirmDialog
        open={removingPhoto !== null}
        title={t("photo.removeTitle", { name: lastRemovingPhoto?.name ?? "" })}
        confirmLabel={t("photo.remove")}
        danger
        busy={busy}
        onClose={() => setRemovingPhoto(null)}
        onConfirm={() => {
          if (!removingPhoto) return;
          void act(`${ideaPath(removingPhoto.id)}/photo`, "DELETE").then(() => setRemovingPhoto(null));
        }}
      >
        <p>{t("photo.removeBody")}</p>
      </ConfirmDialog>

      <ConfirmDialog
        open={removingRecipe !== null}
        title={t("recipe.removeTitle", { name: lastRemovingRecipe?.name ?? "" })}
        confirmLabel={t("recipe.remove")}
        danger
        busy={busy}
        onClose={() => setRemovingRecipe(null)}
        onConfirm={() => {
          if (!removingRecipe) return;
          void act(`${ideaPath(removingRecipe.id)}/recipe`, "DELETE").then(() => setRemovingRecipe(null));
        }}
      >
        <p>{t("recipe.removeBody")}</p>
      </ConfirmDialog>
    </>
  );
}

interface InviteEmailsProps {
  emails: AdminPartyEmails;
  busy: boolean;
  onSend: (personIds: string[], again?: boolean) => void;
}

/** Who the invitation goes to, the button that sends it, and "Send again" for one that may not have arrived. */
function InviteEmails({ emails, busy, onSend }: InviteEmailsProps) {
  const names = (list: PersonRef[]) => joinList(list.map((person) => person.name));
  const count = emails.toInvite.length;
  return (
    <div className="hd-panel hd-admin-emails">
      {!emails.canInvite ? (
        <p>{t("adminParty.emailStarted")}</p>
      ) : count === 0 ? (
        <p>{t("adminParty.emailNobody")}</p>
      ) : (
        <>
          <p>{t("adminParty.emailTo", { names: names(emails.toInvite) })}</p>
          <div className="hd-actions">
            <button type="button" className="hd-btn hd-btn--primary" disabled={busy} onClick={() => onSend(emails.toInvite.map((person) => person.id))}>
              {count === 1 ? t("adminParty.emailButtonOne") : t("adminParty.emailButton", { count })}
            </button>
          </div>
        </>
      )}
      {emails.mayNotHaveArrived.length > 0 ? (
        <>
          <p>{t("adminParty.emailMayNotHaveArrived", { names: names(emails.mayNotHaveArrived) })}</p>
          {emails.canInvite ? (
            <div className="hd-dish-actions">
              {emails.mayNotHaveArrived.map((person) => (
                <button key={person.id} type="button" className="hd-btn hd-btn--text" disabled={busy} onClick={() => onSend([person.id], true)}>
                  {t("adminParty.emailAgain", { name: person.name })}
                </button>
              ))}
            </div>
          ) : null}
        </>
      ) : null}
      {emails.waiting.length > 0 ? <p className="hd-dish-note">{t("adminParty.emailWaiting", { names: names(emails.waiting) })}</p> : null}
      {emails.notConfirmed.length > 0 ? <p className="hd-dish-note">{t("adminParty.emailNotConfirmed", { names: names(emails.notConfirmed) })}</p> : null}
      {emails.invited.length > 0 ? <p className="hd-dish-note">{t("adminParty.emailInvited", { names: names(emails.invited) })}</p> : null}
      {emails.notConnected.length > 0 ? <p className="hd-dish-note">{t("adminParty.emailNotConnected", { names: names(emails.notConnected) })}</p> : null}
      {emails.emailsOff.length > 0 ? <p className="hd-dish-note">{t("adminParty.emailsOff", { names: names(emails.emailsOff) })}</p> : null}
      <p className="hd-dish-note">{t("adminParty.emailHint")}</p>
    </div>
  );
}

interface GuestFormProps {
  people: AdminPerson[];
  guests: PersonRef[];
  busy: boolean;
  onSave: (personIds: string[]) => Promise<string | null>;
}

function GuestForm({ people, guests, busy, onSave }: GuestFormProps) {
  const [ticked, setTicked] = useState(() => new Set(guests.map((guest) => guest.id)));
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(await onSave(people.filter((person) => ticked.has(person.id)).map((person) => person.id)));
  }

  if (people.length === 0) return <p className="on-ground">{t("adminParty.noPeople")}</p>;
  return (
    <form className="hd-form hd-panel" onSubmit={submit}>
      <fieldset className="hd-ticks">
        <legend className="hd-visually-hidden">{t("adminParty.guestsTitle")}</legend>
        {people.map((person) => (
          <CheckboxField
            key={person.id}
            label={person.name}
            checked={ticked.has(person.id)}
            onChange={(event) => {
              const next = new Set(ticked);
              if (event.target.checked) next.add(person.id);
              else next.delete(person.id);
              setTicked(next);
            }}
          />
        ))}
      </fieldset>
      {error ? (
        <p className="hd-form-error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="hd-actions">
        <button type="submit" className="hd-btn hd-btn--primary" disabled={busy}>
          {t("adminParty.saveGuests")}
        </button>
      </div>
    </form>
  );
}

interface AdminIdeaProps {
  idea: Idea;
  guests: PersonRef[];
  busy: boolean;
  onClaim: (personId: string) => void;
  onRemoveCook: (personId: string) => void;
  onDelete: () => void;
  onRemovePhoto: () => void;
  onRemoveRecipe: () => void;
}

function AdminIdea({ idea, guests, busy, onClaim, onRemoveCook, onDelete, onRemovePhoto, onRemoveRecipe }: AdminIdeaProps) {
  const free = guests.filter((guest) => !idea.cooks.some((cook) => cook.id === guest.id));
  const [claimFor, setClaimFor] = useState(free[0]?.id ?? "");
  const selected = free.some((guest) => guest.id === claimFor) ? claimFor : (free[0]?.id ?? "");

  return (
    <li className="hd-panel hd-admin-idea">
      <h4 className="hd-dish-name">{idea.name}</h4>
      <p className="hd-dish-note">
        {idea.note ? `${idea.note} ` : ""}
        {t("party.suggestedBy", { name: idea.suggestedBy.name })}
      </p>
      {idea.cooks.length === 0 ? (
        <p>{t("adminParty.nobody")}</p>
      ) : (
        <div className="hd-dish-actions">
          <span>{t("adminParty.makes")}:</span>
          {idea.cooks.map((cook) => (
            <span key={cook.id} className="hd-cook">
              <strong>{cook.name}</strong>
              <button type="button" className="hd-btn hd-btn--text" disabled={busy} onClick={() => onRemoveCook(cook.id)}>
                {t("adminParty.removeCook", { name: cook.name })}
              </button>
            </span>
          ))}
        </div>
      )}
      <div className="hd-claim-row">
        {free.length > 0 ? (
          <>
            <SelectField
              label={t("adminParty.claimFor")}
              value={selected}
              options={free.map((guest) => ({ value: guest.id, label: guest.name }))}
              onChange={(event) => setClaimFor(event.target.value)}
            />
            <button type="button" className="hd-btn hd-btn--primary" disabled={busy || !selected} onClick={() => onClaim(selected)}>
              {t("adminParty.claim")}
            </button>
          </>
        ) : null}
        {idea.photoId ? (
          <button type="button" className="hd-btn hd-btn--text" disabled={busy} onClick={onRemovePhoto}>
            {t("photo.remove")}
          </button>
        ) : null}
        {idea.hasRecipe ? (
          <button type="button" className="hd-btn hd-btn--text" disabled={busy} onClick={onRemoveRecipe}>
            {t("recipe.remove")}
          </button>
        ) : null}
        <button type="button" className="hd-btn hd-btn--text hd-danger-text" disabled={busy} onClick={onDelete}>
          {t("adminParty.deleteIdea")}
        </button>
      </div>
    </li>
  );
}

interface AdminIdeaBody {
  name: string;
  course: Course;
  note: string | null;
  suggestedBy: string;
  claim: boolean;
}

function AdminIdeaForm({ guests, busy, onAdd }: { guests: PersonRef[]; busy: boolean; onAdd: (body: AdminIdeaBody) => Promise<string | null> }) {
  const [name, setName] = useState("");
  const [course, setCourse] = useState<Course>("main");
  const [note, setNote] = useState("");
  const [suggestedBy, setSuggestedBy] = useState(guests[0]?.id ?? "");
  const [claim, setClaim] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const by = guests.some((guest) => guest.id === suggestedBy) ? suggestedBy : (guests[0]?.id ?? "");

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!name.trim()) return setError(t("idea.nameRequired"));
    const result = await onAdd({ name: name.trim(), course, note: note.trim() || null, suggestedBy: by, claim });
    setError(result);
    if (!result) {
      setName("");
      setNote("");
      setClaim(false);
    }
  }

  return (
    <form className="hd-form hd-panel" onSubmit={submit} noValidate>
      <TextField label={t("idea.name")} value={name} maxLength={LIMITS.name} required onChange={(e) => setName(e.target.value)} />
      <SelectField label={t("idea.course")} value={course} options={COURSE_OPTIONS} onChange={(e) => setCourse(e.target.value as Course)} />
      <TextAreaField label={t("idea.note")} value={note} maxLength={LIMITS.note} rows={2} onChange={(e) => setNote(e.target.value)} />
      <SelectField
        label={t("adminParty.suggestedBy")}
        value={by}
        options={guests.map((guest) => ({ value: guest.id, label: guest.name }))}
        onChange={(e) => setSuggestedBy(e.target.value)}
      />
      <CheckboxField label={t("adminParty.theyMake")} checked={claim} onChange={(e) => setClaim(e.target.checked)} />
      {error ? (
        <p className="hd-form-error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="hd-actions">
        <button type="submit" className="hd-btn hd-btn--primary" disabled={busy}>
          {t("idea.add")}
        </button>
      </div>
    </form>
  );
}
