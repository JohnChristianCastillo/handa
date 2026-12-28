import { useId, useState, type ReactNode } from "react";
import { useNavigate } from "react-router";
import type { KitchenResponse, KitchenSharingResponse, PersonRef } from "../../shared/api";
import { LIMITS } from "../../shared/rules";
import { t } from "../i18n";
import { apiPath } from "../lib/api";
import { errorMessage } from "../lib/errors";
import { useApiData } from "../lib/useApiData";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { LoadError } from "../components/LoadError";
import { useToast } from "../components/Toast";
import { kitchenError, KitchenPage, KitchenTabs, useKitchen } from "./Kitchen";
import { Loading, Shell } from "./Shell";

/** `/kitchen/sharing`: who uses this kitchen, and for its owner who to invite. */
export function KitchenSharingPage() {
  return <KitchenPage>{(view) => <Sharing key={view.ownerId} view={view} />}</KitchenPage>;
}

function Sharing({ view }: { view: KitchenResponse }) {
  const { me, ownerId, people } = view;
  const { change } = useKitchen();
  const { state, reload } = useApiData<KitchenSharingResponse>("/api/kitchen/sharing");
  const toast = useToast();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [ending, setEnding] = useState<PersonRef | null>(null);
  // The last dialog stays rendered while it closes, so its title does not jump.
  const [shown, setShown] = useState<PersonRef | null>(null);

  const mine = ownerId === me.id;
  const owner = people.find((person) => person.id === ownerId);
  const leaving = shown?.id === me.id;

  /** Saves, then loads the lists again, also after a refusal: that means they were out of date. */
  async function run(path: string, method: "PUT" | "DELETE", done: string): Promise<boolean> {
    setBusy(true);
    try {
      await change(path, method, method === "PUT" ? {} : undefined);
      toast(done);
      return true;
    } catch (error) {
      toast(kitchenError(error), "error");
      return false;
    } finally {
      await reload();
      setBusy(false);
    }
  }

  async function end(person: PersonRef) {
    const left = person.id === me.id;
    const ended = await run(
      apiPath`/sharing/people/${person.id}`,
      "DELETE",
      left ? t("sharing.left") : t("sharing.removed", { name: person.name }),
    );
    setEnding(null);
    if (ended && left) navigate("/shopping");
  }

  const askEnd = (person: PersonRef) => {
    setEnding(person);
    setShown(person);
  };

  let invites: ReactNode = null;
  if (mine && state.status === "loading") invites = <Loading />;
  else if (mine && state.status === "error") invites = <LoadError message={errorMessage(state.error)} />;
  else if (mine && state.status === "ready") {
    const { waiting, others } = state.data;
    const full = people.length + waiting.length >= LIMITS.peoplePerKitchen;
    invites = (
      <>
        {waiting.length > 0 ? (
          <People title={t("sharing.waiting")}>
            {waiting.map((person) => (
              <Person
                key={person.id}
                name={person.name}
                action={t("sharing.takeBack")}
                label={t("sharing.takeBackFrom", { name: person.name })}
                busy={busy}
                onClick={() => void run(apiPath`/sharing/invites/${person.id}`, "DELETE", t("sharing.takenBack", { name: person.name }))}
              />
            ))}
          </People>
        ) : null}
        <People title={t("sharing.invite")}>
          {full ? (
            <li className="hd-empty">{t("sharing.full", { count: LIMITS.peoplePerKitchen })}</li>
          ) : (
            others.map((person) => (
              <Person
                key={person.id}
                name={person.name}
                action={t("sharing.invite")}
                label={t("sharing.inviteName", { name: person.name })}
                busy={busy}
                onClick={() => void run(apiPath`/sharing/invites/${person.id}`, "PUT", t("sharing.invited", { name: person.name }))}
              />
            ))
          )}
          {!full && others.length === 0 ? <li className="hd-empty">{t("sharing.nobody")}</li> : null}
        </People>
      </>
    );
  }

  return (
    <Shell visitor={view} area="kitchen">
      <KitchenTabs current="shopping" atPage={false} />
      <h1 className="hd-title hd-kitchen-title on-ground">{t("sharing.title")}</h1>
      <p className="hd-lead on-ground">{t("sharing.about")}</p>

      <People title={mine ? t("sharing.inYours") : t("sharing.inKitchenOf", { name: owner?.name ?? "?" })}>
        {people.map((person) => {
          const isMe = person.id === me.id;
          const canEnd = person.id !== ownerId && (mine || isMe);
          return (
            <Person
              key={person.id}
              name={isMe ? t("party.you") : person.name}
              action={canEnd ? t(isMe ? "sharing.leave" : "sharing.remove") : null}
              label={isMe ? t("sharing.leave") : t("sharing.removeName", { name: person.name })}
              busy={busy}
              onClick={() => askEnd(person)}
            />
          );
        })}
      </People>

      {invites}

      <ConfirmDialog
        open={ending !== null}
        title={leaving ? t("sharing.leaveTitle", { name: owner?.name ?? "?" }) : t("sharing.removeTitle", { name: shown?.name ?? "" })}
        confirmLabel={t(leaving ? "sharing.leave" : "sharing.remove")}
        danger
        busy={busy}
        onClose={() => setEnding(null)}
        onConfirm={() => ending && void end(ending)}
      >
        <p>{leaving ? t("sharing.leaveBody") : t("sharing.removeBody", { name: shown?.name ?? "" })}</p>
      </ConfirmDialog>
    </Shell>
  );
}

function People({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section className="hd-course" aria-labelledby={id}>
      <div className="hd-course-head on-ground">
        <h2 className="hd-heading" id={id}>
          {title}
        </h2>
      </div>
      <ul className="hd-tray">{children}</ul>
    </section>
  );
}

interface PersonProps {
  name: string;
  /** Null: nothing to do with this person. */
  action: string | null;
  label: string;
  busy: boolean;
  onClick: () => void;
}

function Person({ name, action, label, busy, onClick }: PersonProps) {
  return (
    <li className="hd-dish hd-sharing-row">
      <p className="hd-dish-name">{name}</p>
      {action ? (
        <button type="button" className="hd-btn hd-btn--text" aria-label={label} disabled={busy} onClick={onClick}>
          {action}
        </button>
      ) : null}
    </li>
  );
}
