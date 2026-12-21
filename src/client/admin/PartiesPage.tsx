import { Link, useNavigate } from "react-router";
import type { AdminPartiesResponse, AdminPartyResponse } from "../../shared/api";
import { t } from "../i18n";
import { api } from "../lib/api";
import { formatWhen } from "../lib/dates";
import { errorMessage } from "../lib/errors";
import { useApiData, useNow } from "../lib/useApiData";
import { LoadError } from "../components/LoadError";
import { Loading } from "../pages/Shell";
import { AdminShell } from "./AdminShell";
import { PartyForm, type PartyValues } from "./PartyForm";

/** `/admin`: every party, and a form for a new one. */
export function PartiesPage() {
  const { state } = useApiData<AdminPartiesResponse>("/api/admin/parties");
  const navigate = useNavigate();
  const now = useNow();

  async function create(values: PartyValues): Promise<string | null> {
    try {
      const view = await api<AdminPartyResponse>("/api/admin/parties", { method: "POST", body: values });
      void navigate(`/admin/parties/${view.party.id}`);
      return null;
    } catch (error) {
      return errorMessage(error);
    }
  }

  return (
    <AdminShell>
      <h1 className="hd-title on-ground">{t("admin.parties")}</h1>
      <section className="hd-admin-section">
        <h2 className="hd-heading on-ground">{t("parties.listTitle")}</h2>
        {state.status === "loading" ? <Loading /> : null}
        {state.status === "error" ? <LoadError message={errorMessage(state.error)} /> : null}
        {state.status === "ready" && state.data.parties.length === 0 ? <p className="on-ground">{t("parties.none")}</p> : null}
        {state.status === "ready" ? (
          <ul className="hd-admin-list">
            {state.data.parties.map((party) => (
              <li key={party.id} className="hd-panel hd-admin-row">
                <div>
                  <h3 className="hd-dish-name">
                    <Link to={`/admin/parties/${party.id}`}>{party.name}</Link>
                  </h3>
                  <p className="hd-dish-note">
                    {formatWhen(party.startsAt, now)}. {t("parties.counts", { guests: party.guestCount, ideas: party.ideaCount })}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        ) : null}
      </section>
      <section className="hd-admin-section">
        <h2 className="hd-heading on-ground">{t("parties.newTitle")}</h2>
        <PartyForm submitLabel={t("parties.create")} onSubmit={create} />
      </section>
    </AdminShell>
  );
}
