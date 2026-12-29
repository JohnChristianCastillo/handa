import { useState, type FormEvent } from "react";
import type { AdminEmailsResponse, AdminEmailStatus, AdminLinkResponse, AdminPeopleResponse, AdminPerson, AdminPersonResponse } from "../../shared/api";
import { LIMITS } from "../../shared/rules";
import { t } from "../i18n";
import { api, apiPath } from "../lib/api";
import { errorMessage } from "../lib/errors";
import { useApiData } from "../lib/useApiData";
import { useFormKey } from "../lib/useFormKey";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { Dialog } from "../components/Dialog";
import { CheckboxField, TextAreaField, TextField } from "../components/Field";
import { Loading } from "../pages/Shell";
import { LoadError } from "../components/LoadError";
import { useToast } from "../components/Toast";
import { AdminShell } from "./AdminShell";

/** `/admin/people`: add people, copy their links, mark yourself. */
export function PeoplePage() {
  const { state, setData } = useApiData<AdminPeopleResponse>("/api/admin/people");
  return (
    <AdminShell>
      <h1 className="hd-title on-ground">{t("admin.people")}</h1>
      {state.status === "loading" ? <Loading /> : null}
      {state.status === "error" ? <LoadError message={errorMessage(state.error)} /> : null}
      {state.status === "ready" ? <PeopleAdmin {...state.data} setData={setData} /> : null}
    </AdminShell>
  );
}

/** Why adding a person's address failed. */
function emailProblemText({ reason, code }: NonNullable<AdminEmailStatus["problem"]>): string {
  if (reason === "refused" && code !== null) return t("people.emailProblem.refusedCode", { code });
  return t(`people.emailProblem.${reason}`);
}

/** Under a connected person's name: whether emails reach them. Null while that is not known. */
function emailLine(person: AdminPerson, status: AdminEmailStatus | undefined): string | null {
  if (status?.problem) return emailProblemText(status.problem);
  if (status) return t(`people.emailStatus.${status.status}`);
  return person.emailsUnconfirmed ? t("people.emailsUnconfirmed") : null;
}

interface PeopleAdminProps extends AdminPeopleResponse {
  setData: (data: AdminPeopleResponse) => void;
}

function PeopleAdmin({ people, checksEmails, setData }: PeopleAdminProps) {
  // Apart, because it may have to wait for Cloudflare.
  const { state: emails } = useApiData<AdminEmailsResponse>("/api/admin/people/emails");
  const { statuses = {}, emailCheck = null } = emails.status === "ready" ? emails.data : {};
  const toast = useToast();
  const [names, setNames] = useState("");
  const [addError, setAddError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [newLinkFor, setNewLinkFor] = useState<AdminPerson | null>(null);
  const [lastNewLinkFor, setLastNewLinkFor] = useState<AdminPerson | null>(null);
  const [manual, setManual] = useState<{ name: string; link: string } | null>(null);
  const [lastManual, setLastManual] = useState<{ name: string; link: string } | null>(null);
  const [renaming, setRenaming] = useState<AdminPerson | null>(null);
  const [lastRenaming, setLastRenaming] = useState<AdminPerson | null>(null);
  const [removing, setRemoving] = useState<AdminPerson | null>(null);
  const [lastRemoving, setLastRemoving] = useState<AdminPerson | null>(null);
  const [kitchenOff, setKitchenOff] = useState<AdminPerson | null>(null);
  const [lastKitchenOff, setLastKitchenOff] = useState<AdminPerson | null>(null);

  function replacePerson(person: AdminPerson) {
    setData({ checksEmails, people: people.map((p) => (p.id === person.id ? person : p)) });
  }

  async function add(event: FormEvent) {
    event.preventDefault();
    const list = names
      .split("\n")
      .map((name) => name.trim())
      .filter(Boolean);
    if (list.length === 0) return setAddError(t("people.namesRequired"));
    if (list.length > LIMITS.peoplePerRequest) return setAddError(t("people.tooMany", { max: LIMITS.peoplePerRequest }));
    setBusy(true);
    try {
      setData(await api<AdminPeopleResponse>("/api/admin/people", { method: "POST", body: { names: list } }));
      setNames("");
      setAddError(undefined);
      toast(t("people.added", { count: list.length }));
    } catch (error) {
      setAddError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  /** Gets the link and copies it; when copying is not allowed, shows it to copy by hand. */
  async function copyLink(person: AdminPerson, fresh: boolean) {
    setBusy(true);
    try {
      const path = apiPath`/api/admin/people/${person.id}` + (fresh ? "/new-link" : "/link");
      const result = await api<AdminLinkResponse>(path, { method: "POST" });
      replacePerson(result.person);
      try {
        await navigator.clipboard.writeText(result.link);
        toast(t("people.copied", { name: person.name }));
      } catch {
        const shown = { name: person.name, link: result.link };
        setManual(shown);
        setLastManual(shown);
      }
    } catch (error) {
      toast(errorMessage(error), "error");
    } finally {
      setBusy(false);
      setNewLinkFor(null);
    }
  }

  /** Returns an error to show in the rename form, or null when done. */
  async function rename(person: AdminPerson, name: string): Promise<string | null> {
    setBusy(true);
    try {
      const result = await api<AdminPersonResponse>(apiPath`/api/admin/people/${person.id}`, { method: "PATCH", body: { name } });
      replacePerson(result.person);
      setRenaming(null);
      toast(t("people.renamed", { name: result.person.name }));
      return null;
    } catch (error) {
      return errorMessage(error);
    } finally {
      setBusy(false);
    }
  }

  async function remove(person: AdminPerson) {
    setBusy(true);
    try {
      await api<void>(apiPath`/api/admin/people/${person.id}`, { method: "DELETE" });
      setData({ checksEmails, people: people.filter((p) => p.id !== person.id) });
      toast(t("people.removed", { name: person.name }));
    } catch (error) {
      toast(errorMessage(error), "error");
    } finally {
      setBusy(false);
      setRemoving(null);
    }
  }

  async function switchKitchen(person: AdminPerson, on: boolean) {
    setBusy(true);
    try {
      const path = apiPath`/api/admin/people/${person.id}/kitchen`;
      replacePerson((await api<AdminPersonResponse>(path, { method: on ? "PUT" : "DELETE" })).person);
      toast(t(on ? "people.kitchenOn" : "people.kitchenOff", { name: person.name }));
    } catch (error) {
      toast(errorMessage(error), "error");
    } finally {
      setBusy(false);
      setKitchenOff(null);
    }
  }

  /** Null goes back to the default. Returns an error to show, or null when saved. */
  async function saveLimit(person: AdminPerson, recipeLimit: number | null): Promise<string | null> {
    setBusy(true);
    try {
      const path = apiPath`/api/admin/people/${person.id}/kitchen/limit`;
      replacePerson((await api<AdminPersonResponse>(path, { method: "PUT", body: { recipeLimit } })).person);
      toast(t("people.limitSaved", { name: person.name, limit: recipeLimit ?? LIMITS.recipesPerPerson }));
      return null;
    } catch (error) {
      return errorMessage(error);
    } finally {
      setBusy(false);
    }
  }

  async function markMe(person: AdminPerson) {
    setBusy(true);
    try {
      setData(await api<AdminPeopleResponse>(apiPath`/api/admin/people/${person.id}/me`, { method: "POST" }));
    } catch (error) {
      toast(errorMessage(error), "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <section className="hd-admin-section">
        <h2 className="hd-heading on-ground">{t("people.addTitle")}</h2>
        <form className="hd-form hd-panel" onSubmit={add} noValidate>
          <TextAreaField
            label={t("people.names")}
            value={names}
            rows={4}
            error={addError}
            onChange={(event) => {
              setNames(event.target.value);
              setAddError(undefined);
            }}
          />
          <div className="hd-actions">
            <button type="submit" className="hd-btn hd-btn--primary" disabled={busy}>
              {t("people.add")}
            </button>
          </div>
        </form>
      </section>

      <section className="hd-admin-section">
        <h2 className="hd-heading on-ground">{t("people.listTitle")}</h2>
        {emailCheck === "no_access" || emailCheck === "unavailable" ? (
          <p className="on-ground">{t(`people.emailCheck.${emailCheck}`)}</p>
        ) : null}
        {people.length === 0 ? <p className="on-ground">{t("people.none")}</p> : null}
        <ul className="hd-admin-list">
          {people.map((person) => (
            <li key={person.id} className="hd-panel hd-admin-row">
              <div>
                <h3 className="hd-dish-name">{person.name}</h3>
                <p className="hd-dish-note">
                  {person.isHost ? `${t("people.isMe")}. ` : ""}
                  {person.googleEmail ? null : person.hasLink ? t("people.hasLink") : t("people.noLink")}
                </p>
                <EmailLine text={emailLine(person, person.googleEmail ? statuses[person.id] : undefined)} coming={checksEmails && person.googleEmail !== null} />
              </div>
              <div className="hd-dish-actions">
                {person.googleEmail ? (
                  // In place of "Copy link": a connected person has no link.
                  <span className="hd-connected-as">{t("people.connectedAs", { email: person.googleEmail })}</span>
                ) : (
                  <button type="button" className="hd-btn hd-btn--primary" disabled={busy} onClick={() => copyLink(person, false)}>
                    {t("people.copyLink")}
                  </button>
                )}
                <button
                  type="button"
                  className="hd-btn hd-btn--text"
                  disabled={busy}
                  onClick={() => {
                    setNewLinkFor(person);
                    setLastNewLinkFor(person);
                  }}
                >
                  {t("people.newLink")}
                </button>
                {person.isHost ? null : (
                  <button type="button" className="hd-btn hd-btn--text" disabled={busy} onClick={() => markMe(person)}>
                    {t("people.markMe")}
                  </button>
                )}
                <button
                  type="button"
                  className="hd-btn hd-btn--text"
                  disabled={busy}
                  onClick={() => {
                    setRenaming(person);
                    setLastRenaming(person);
                  }}
                >
                  {t("people.rename")}
                </button>
                <button
                  type="button"
                  className="hd-btn hd-btn--text hd-danger-text"
                  disabled={busy}
                  onClick={() => {
                    setRemoving(person);
                    setLastRemoving(person);
                  }}
                >
                  {t("people.remove")}
                </button>
              </div>
              <div className="hd-admin-kitchen">
                <CheckboxField
                  label={t("people.kitchen")}
                  aria-label={t("people.kitchenFor", { name: person.name })}
                  checked={person.kitchen}
                  disabled={busy}
                  onChange={(event) => {
                    if (event.target.checked) return void switchKitchen(person, true);
                    setKitchenOff(person);
                    setLastKitchenOff(person);
                  }}
                />
                {person.kitchen ? (
                  <LimitField person={person} busy={busy} onSubmit={(limit) => saveLimit(person, limit)} />
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      </section>

      <ConfirmDialog
        open={newLinkFor !== null}
        title={t("people.newLinkTitle", { name: lastNewLinkFor?.name ?? "" })}
        confirmLabel={t("people.newLinkYes")}
        danger
        busy={busy}
        onClose={() => setNewLinkFor(null)}
        onConfirm={() => newLinkFor && void copyLink(newLinkFor, true)}
      >
        <p>
          {lastNewLinkFor?.googleEmail
            ? t("people.newLinkGoogleBody", { name: lastNewLinkFor.name, email: lastNewLinkFor.googleEmail })
            : t("people.newLinkBody", { name: lastNewLinkFor?.name ?? "" })}
        </p>
      </ConfirmDialog>

      <Dialog open={renaming !== null} onClose={() => setRenaming(null)} title={t("people.renameTitle", { name: lastRenaming?.name ?? "" })}>
        {renaming ? (
          <RenameForm person={renaming} busy={busy} onSubmit={(name) => rename(renaming, name)} onCancel={() => setRenaming(null)} />
        ) : null}
      </Dialog>

      <ConfirmDialog
        open={removing !== null}
        title={t("people.removeTitle", { name: lastRemoving?.name ?? "" })}
        confirmLabel={t("people.remove")}
        danger
        busy={busy}
        onClose={() => setRemoving(null)}
        onConfirm={() => removing && void remove(removing)}
      >
        <p>{t("people.removeBody", { name: lastRemoving?.name ?? "" })}</p>
      </ConfirmDialog>

      <ConfirmDialog
        open={kitchenOff !== null}
        title={t("people.kitchenOffTitle", { name: lastKitchenOff?.name ?? "" })}
        confirmLabel={t("people.kitchenOffYes")}
        danger
        busy={busy}
        onClose={() => setKitchenOff(null)}
        onConfirm={() => kitchenOff && void switchKitchen(kitchenOff, false)}
      >
        <p>{t("people.kitchenOffBody", { name: lastKitchenOff?.name ?? "" })}</p>
      </ConfirmDialog>

      <Dialog open={manual !== null} onClose={() => setManual(null)} title={t("people.copyTitle", { name: lastManual?.name ?? "" })}>
        <p>{t("people.copyManual")}</p>
        <TextField label={t("people.linkLabel")} value={lastManual?.link ?? ""} readOnly onFocus={(event) => event.target.select()} />
      </Dialog>
    </>
  );
}

/** Keeps its place while the answer is on its way, so the rows do not jump. */
function EmailLine({ text, coming }: { text: string | null; coming: boolean }) {
  return text || coming ? <p className="hd-dish-note">{text ?? "\u00a0"}</p> : null;
}

interface LimitFormProps {
  person: AdminPerson;
  busy: boolean;
  onSubmit: (limit: number | null) => Promise<string | null>;
}

/** Starts again from the saved number after saving. */
function LimitField({ onSubmit, ...rest }: LimitFormProps) {
  const { key, onInput, onSaved } = useFormKey(String(rest.person.recipeLimit));
  return (
    <div onInput={onInput}>
      <LimitForm
        key={key}
        {...rest}
        onSubmit={async (limit) => {
          const error = await onSubmit(limit);
          if (error === null) onSaved();
          return error;
        }}
      />
    </div>
  );
}

/** "Recipe limit": a number, or empty for the default. */
function LimitForm({ person, busy, onSubmit }: LimitFormProps) {
  const saved = person.recipeLimit === null ? "" : String(person.recipeLimit);
  const [text, setText] = useState(saved);
  const [error, setError] = useState<string>();
  const typed = text.trim();

  async function submit(event: FormEvent) {
    event.preventDefault();
    const limit = typed === "" ? null : Number(typed);
    if (limit !== null && (!/^\d+$/.test(typed) || limit < 1 || limit > LIMITS.recipesPerPersonMax)) {
      return setError(t("people.limitInvalid", { max: LIMITS.recipesPerPersonMax }));
    }
    setError((await onSubmit(limit)) ?? undefined);
  }

  return (
    <form className="hd-admin-limit" onSubmit={(event) => void submit(event)} noValidate>
      <TextField
        label={t("people.recipeLimit")}
        placeholder={t("people.limitDefault", { limit: LIMITS.recipesPerPerson })}
        value={text}
        inputMode="numeric"
        autoComplete="off"
        error={error}
        onChange={(event) => {
          setText(event.target.value);
          setError(undefined);
        }}
      />
      {typed !== saved ? (
        <button type="submit" className="hd-btn hd-btn--quiet" disabled={busy}>
          {t("common.save")}
        </button>
      ) : null}
    </form>
  );
}

interface RenameFormProps {
  person: AdminPerson;
  busy: boolean;
  onSubmit: (name: string) => Promise<string | null>;
  onCancel: () => void;
}

function RenameForm({ person, busy, onSubmit, onCancel }: RenameFormProps) {
  const [name, setName] = useState(person.name);
  const [error, setError] = useState<string>();

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!name.trim()) return setError(t("people.namesRequired"));
    setError((await onSubmit(name.trim())) ?? undefined);
  }

  return (
    <form className="hd-form" onSubmit={submit} noValidate>
      <TextField
        label={t("people.newName")}
        value={name}
        maxLength={LIMITS.name}
        autoComplete="off"
        data-autofocus
        error={error}
        onChange={(event) => {
          setName(event.target.value);
          setError(undefined);
        }}
      />
      <div className="hd-actions">
        <button type="submit" className="hd-btn hd-btn--primary" disabled={busy}>
          {t("common.save")}
        </button>
        <button type="button" className="hd-btn hd-btn--quiet" onClick={onCancel}>
          {t("common.cancel")}
        </button>
      </div>
    </form>
  );
}
