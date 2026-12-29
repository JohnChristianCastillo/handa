import { Link } from "react-router";
import type { CalendarParty } from "../../shared/api";
import { brusselsParts } from "../../shared/dates";
import { t } from "../i18n";
import { useToast } from "../components/Toast";
import { kitchenError } from "./Kitchen";

/** A party on a day: only a link, it is changed in the party. The square is in that party's own rim colour. */
export function PartyLine({ party }: { party: CalendarParty }) {
  return (
    <p className="hd-day-party">
      <span className="hd-day-party-mark" data-theme={party.theme} aria-hidden="true" />
      <span>
        {t("calendar.party")} <Link to={`/p/${encodeURIComponent(party.id)}`}>{party.name}</Link>{" "}
        {t("calendar.partyAt", { time: brusselsParts(party.startsAt).time })}
      </span>
    </p>
  );
}

/** Runs a change of the kitchen, then loads the calendar again: the kitchen's own answer has no past or finished meals. */
export function useCalendarChange(reload: () => Promise<void>) {
  const toast = useToast();
  /** False when it failed; why is shown as a toast. */
  return async (action: () => Promise<unknown>, done?: string): Promise<boolean> => {
    let saved = true;
    try {
      await action();
      if (done) toast(done);
    } catch (error) {
      saved = false;
      toast(kitchenError(error), "error");
    }
    await reload();
    return saved;
  };
}
