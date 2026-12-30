import { useEffect, useId, useState, type ReactNode } from "react";
import { Link } from "react-router";
import type { KitchenItem, KitchenResponse } from "../../shared/api";
import { matchKey } from "../../shared/names";
import { joinList, t } from "../i18n";
import { apiPath, ApiRequestError } from "../lib/api";
import {
  kitchenLine,
  kitchenNames,
  kitchenSections,
  marksFor,
  SHOPPING_DAYS,
  withAtHome,
  type KitchenPart,
  type KitchenRow,
} from "../lib/kitchen";
import { Columns } from "../components/Columns";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { Dialog } from "../components/Dialog";
import { Segments } from "../components/Segments";
import { useToast } from "../components/Toast";
import { KitchenPage, KitchenTabs, kitchenError, useKitchen } from "./Kitchen";
import { Shell } from "./Shell";
import { CheckBox, ItemForm, type ItemValues } from "./ShoppingList";

/** `/shopping`: the kitchen's shopping list. Without Kitchen access there is no such page. */
export function KitchenShoppingPage() {
  return <KitchenPage>{(view) => <KitchenList view={view} />}</KitchenPage>;
}

const REFRESH_MS = 30_000;

/** Asks for the list again every 30 seconds while this page is visible, so people in the shop see each other's ticks. */
function useRefresh(refresh: () => void) {
  useEffect(() => {
    let timer: number | undefined;
    const follow = () => {
      window.clearInterval(timer);
      timer = document.visibilityState === "visible" ? window.setInterval(refresh, REFRESH_MS) : undefined;
    };
    follow();
    document.addEventListener("visibilitychange", follow);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", follow);
    };
  }, [refresh]);
}

const DAY_OPTIONS = SHOPPING_DAYS.map((value) => ({ value, label: value === "1" ? t("kitchen.today") : t("kitchen.days", { count: value }) }));

type Pending = { kind: "edit" | "delete"; item: KitchenItem };

interface RowActions {
  meId: string;
  /** Then only ticking works. */
  offline: boolean;
  pantry: ReadonlySet<string>;
  tick: (name: string, parts: readonly KitchenPart[], got: boolean) => void;
  setAtHome: (name: string, atHome: boolean) => void;
  open: (pending: Pending) => void;
}

function KitchenList({ view }: { view: KitchenResponse }) {
  const { change, tick: saveTicks, refresh, offline, days, setDays } = useKitchen();
  const toast = useToast();
  const [pending, setPending] = useState<Pending | null>(null);
  // The last dialog stays rendered while it closes, so its title does not jump.
  const [shown, setShown] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);
  const [showAtHome, setShowAtHome] = useState(false);
  const atHomeId = useId();
  useRefresh(refresh);

  const { toBuy, atHome, gotIt } = kitchenSections(view, days);
  const pantry = new Set(view.pantry);
  const sharedWith = view.people.filter((person) => person.id !== view.me.id).map((person) => person.name);
  const close = () => setPending(null);
  const fail = (error: unknown) => toast(kitchenError(error), "error");

  async function tick(name: string, parts: readonly KitchenPart[], got: boolean) {
    try {
      const result = await saveTicks(marksFor(parts, got));
      if (result === "gone") toast(t("kitchen.gone"), "error");
      else if (got) toast(t("shopping.moved", { name }));
    } catch (error) {
      fail(error);
    }
  }

  async function setAtHome(name: string, on: boolean) {
    try {
      await change("/pantry", "PUT", { name, atHome: on }, (current) => withAtHome(current, name, on));
      toast(t(on ? "kitchen.nowAtHome" : "kitchen.notAtHomeNow", { name }));
    } catch (error) {
      fail(error);
    }
  }

  async function add({ name, amount }: ItemValues): Promise<string | null> {
    try {
      await change("/items", "POST", { name, amount });
      toast(t(pantry.has(matchKey(name)) ? "kitchen.addedAtHome" : "shopping.added", { name }));
      return null;
    } catch (error) {
      return kitchenError(error);
    }
  }

  async function edit(item: KitchenItem, { name, amount }: ItemValues): Promise<string | null> {
    try {
      await change(apiPath`/items/${item.id}`, "PATCH", { name, amount });
      close();
      return null;
    } catch (error) {
      if (!(error instanceof ApiRequestError && error.code === "not_found")) return kitchenError(error);
      close();
      fail(error);
      return null;
    }
  }

  async function remove(path: string) {
    setBusy(true);
    try {
      await change(path, "DELETE");
    } catch (error) {
      fail(error);
    } finally {
      setBusy(false);
      close();
    }
  }

  const actions: RowActions = {
    meId: view.me.id,
    offline,
    pantry,
    tick: (name, parts, got) => void tick(name, parts, got),
    setAtHome: (name, on) => void setAtHome(name, on),
    open: (next) => {
      setPending(next);
      setShown(next);
    },
  };
  const rows = (list: readonly KitchenRow[]) => list.map((row) => <Row key={row.key} row={row} actions={actions} />);

  let emptyText = t("kitchen.nothingToBuy");
  if (atHome.length > 0) emptyText = t("kitchen.onlyAtHome");
  else if (gotIt.length > 0) emptyText = t("shopping.allBought");

  return (
    <Shell visitor={view} area="kitchen" art="kitchen">
      <KitchenTabs current="shopping" />
      <div className="hd-kitchen-head on-ground">
        <h1 className="hd-title hd-kitchen-title">{t("tabs.shopping")}</h1>
        {sharedWith.length > 0 ? (
          <p className="hd-shared-line">
            <span>{t("sharing.with", { names: joinList(sharedWith) })}</span>
            <Link to="/kitchen/sharing">{t("sharing.title")}</Link>
          </p>
        ) : null}
      </div>
      <Columns
        right={(index) => index !== 1}
        cards={[
          <div className="hd-panel" key="add">
            {/* Always there, so screen readers hear it change. */}
            <div role="status">{offline ? <p className="hd-offline">{t("kitchen.offline")}</p> : null}</div>
            <ItemForm names={kitchenNames(view)} layout="row" disabled={offline} submitLabel={t("shopping.add")} onSubmit={add} />
            <div className="hd-shop-days">
              <span aria-hidden="true">{t("kitchen.shoppingFor")}</span>
              <Segments label={t("kitchen.shoppingFor")} options={DAY_OPTIONS} value={days} onChange={setDays} />
            </div>
          </div>,
          <Section key="buy" title={t("shopping.toBuy")}>
            <ul className="hd-tray">
              {toBuy.length === 0 ? <li className="hd-empty">{emptyText}</li> : null}
              {rows(toBuy)}
            </ul>
          </Section>,
          atHome.length > 0 ? (
            <Section
              key="home"
              title={t("kitchen.atHome")}
              action={
                <button
                  type="button"
                  className="hd-btn hd-btn--quiet"
                  aria-expanded={showAtHome}
                  aria-controls={atHomeId}
                  onClick={() => setShowAtHome(!showAtHome)}
                >
                  {showAtHome ? t("shopping.waitingHide") : t("shopping.waitingShow", { count: atHome.length })}
                </button>
              }
            >
              <ul className="hd-tray" id={atHomeId} hidden={!showAtHome}>
                {rows(atHome)}
              </ul>
            </Section>
          ) : null,
          gotIt.length > 0 ? (
            <Section
              key="got"
              title={t("shopping.bought")}
              action={
                view.items.some((item) => item.gotBy) ? (
                  <button type="button" className="hd-btn hd-btn--quiet" disabled={busy || offline} onClick={() => void remove("/items/got")}>
                    {t("kitchen.clearGot")}
                  </button>
                ) : null
              }
            >
              <ul className="hd-tray">{rows(gotIt)}</ul>
            </Section>
          ) : null,
        ]}
      />

      {/* Below the list, because most people look for it once. */}
      {sharedWith.length === 0 ? (
        <p className="hd-shared-line hd-shared-line--end on-ground">
          <Link to="/kitchen/sharing">{t("sharing.start")}</Link>
        </p>
      ) : null}

      <Dialog open={pending?.kind === "edit"} onClose={close} title={t("shopping.editTitle")}>
        {shown?.kind === "edit" ? (
          <ItemForm
            names={kitchenNames(view)}
            initial={{ name: shown.item.name, amount: shown.item.amount ?? "", dishId: "" }}
            layout="dialog"
            disabled={offline}
            submitLabel={t("common.save")}
            onSubmit={(values) => edit(shown.item, values)}
            onCancel={close}
          />
        ) : null}
      </Dialog>
      <ConfirmDialog
        open={pending?.kind === "delete"}
        title={t("shopping.deleteTitle", { name: shown?.item.name ?? "" })}
        confirmLabel={t("shopping.delete")}
        danger
        busy={busy || offline}
        onClose={close}
        onConfirm={() => shown && void remove(apiPath`/items/${shown.item.id}`)}
      >
        <p>{t("kitchen.deleteItemBody")}</p>
      </ConfirmDialog>
    </Shell>
  );
}

function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  const id = useId();
  return (
    <section className="hd-course" aria-labelledby={id}>
      <div className="hd-course-head on-ground">
        <h2 className="hd-heading" id={id}>
          {title}
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}

/** Amounts this long go under the name on phones. */
const LONG_AMOUNT = 8;

/** One ingredient. "More" opens what else can be done with it, and "Show 2 items" there where it comes from. */
function Row({ row, actions }: { row: KitchenRow; actions: RowActions }) {
  const { meId, offline, pantry, tick, setAtHome } = actions;
  const [showMore, setShowMore] = useState(false);
  const [showParts, setShowParts] = useState(false);
  const moreId = useId();
  const partsId = useId();
  const { name, amount, parts } = row;
  const several = parts.length > 1;
  const got = parts.every((part) => part.gotBy);
  const atHome = pantry.has(row.key);
  const line = kitchenLine(parts, meId);

  return (
    <li className={`hd-dish hd-item hd-item--kitchen${got ? " hd-item--bought" : ""}`}>
      <Tick
        checked={got}
        label={several ? t("shopping.checkAll", { name, count: parts.length }) : t("shopping.check", { name })}
        onClick={() => tick(name, parts, !got)}
      />
      <div className="hd-item-text">
        <p className="hd-dish-name">{name}</p>
        {line ? <p className="hd-dish-note">{line}</p> : null}
      </div>
      {amount ? <p className={`hd-item-amount${amount.length > LONG_AMOUNT ? " hd-item-amount--long" : ""}`}>{amount}</p> : null}
      <button
        type="button"
        className="hd-btn hd-btn--text hd-item-more"
        aria-label={t("kitchen.moreFor", { name })}
        aria-expanded={showMore}
        aria-controls={moreId}
        onClick={() => setShowMore(!showMore)}
      >
        {showMore ? t("kitchen.less") : t("kitchen.more")}
      </button>
      <div className="hd-dish-actions hd-item-actions" id={moreId} hidden={!showMore}>
        {several ? (
          <button type="button" className="hd-btn hd-btn--text" aria-expanded={showParts} aria-controls={partsId} onClick={() => setShowParts(!showParts)}>
            {showParts ? t("shopping.hideItems") : t("shopping.showItems", { count: parts.length })}
          </button>
        ) : null}
        <button type="button" className="hd-btn hd-btn--text" disabled={offline} onClick={() => setAtHome(name, !atHome)}>
          {atHome ? t("kitchen.notUsuallyAtHome") : t("kitchen.usuallyAtHome")}
        </button>
        {several ? null : <ItemButtons part={parts[0]!} actions={actions} />}
      </div>
      {several ? (
        <ul className="hd-merged-items" id={partsId} hidden={!showMore || !showParts} aria-label={t("shopping.separate", { name })}>
          {parts.map((part) => (
            <Part key={part.key} part={part} actions={actions} />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

function Part({ part, actions }: { part: KitchenPart; actions: RowActions }) {
  const { meId, tick } = actions;
  const line = kitchenLine([part], meId);
  const got = part.gotBy !== null;
  return (
    <li className={`hd-dish hd-item${got ? " hd-item--bought" : ""}`}>
      <Tick checked={got} label={t("shopping.check", { name: line ? `${part.name}, ${line}` : part.name })} onClick={() => tick(part.name, [part], !got)} />
      <div className="hd-item-text">
        <p className="hd-dish-name">{part.name}</p>
        {line ? <p className="hd-dish-note">{line}</p> : null}
      </div>
      {part.amount ? <p className="hd-item-amount hd-item-amount--wide">{part.amount}</p> : <span aria-hidden="true" />}
      {part.item ? (
        <div className="hd-dish-actions hd-item-actions">
          <ItemButtons part={part} actions={actions} />
        </div>
      ) : null}
    </li>
  );
}

/** Only a hand-added item is changed here; an ingredient is changed in its recipe. */
function ItemButtons({ part: { item }, actions: { offline, open } }: { part: KitchenPart; actions: RowActions }) {
  if (!item) return null;
  return (
    <>
      <button type="button" className="hd-btn hd-btn--text" disabled={offline} onClick={() => open({ kind: "edit", item })}>
        {t("shopping.edit")}
      </button>
      <button type="button" className="hd-btn hd-btn--text" disabled={offline} onClick={() => open({ kind: "delete", item })}>
        {t("shopping.delete")}
      </button>
    </>
  );
}

export function Tick({ checked, label, disabled, onClick }: { checked: boolean; label: string; disabled?: boolean; onClick: () => void }) {
  return (
    <button type="button" role="checkbox" aria-checked={checked} aria-label={label} className="hd-item-check" disabled={disabled} onClick={onClick}>
      <CheckBox checked={checked} />
    </button>
  );
}
