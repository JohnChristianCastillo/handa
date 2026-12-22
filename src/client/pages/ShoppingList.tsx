import { useId, useState, type FormEvent, type ReactNode } from "react";
import type { Idea, ParticipantPartyResponse, ShoppingItem } from "../../shared/api";
import { canChangeItem, canDropGetting, canGetItem, canUseShopping, LIMITS, type ShoppingFacts, type Viewer } from "../../shared/rules";
import { t } from "../i18n";
import { api, ApiRequestError } from "../lib/api";
import { changedMessage, errorMessage } from "../lib/errors";
import { dishIngredients, itemLine, splitItems, withMarks, type ItemGroup, type PendingMarks } from "../lib/shopping";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { Dialog } from "../components/Dialog";
import { SelectField, TextField } from "../components/Field";
import { useToast } from "../components/Toast";

export interface ShoppingProps {
  view: ParticipantPartyResponse;
  now: number;
  viewer: Viewer;
  marks: PendingMarks;
  setMarks: (update: (marks: PendingMarks) => PendingMarks) => void;
  setView: (view: ParticipantPartyResponse) => void;
  reload: () => Promise<void>;
}

type Pending = { kind: "edit"; item: ShoppingItem } | { kind: "delete"; item: ShoppingItem };

interface ItemActions {
  busy: boolean;
  add: (values: ItemValues) => Promise<string | null>;
  act: (path: string, method: "PUT" | "DELETE") => Promise<void>;
  mark: (item: ShoppingItem, bought: boolean) => Promise<void>;
  open: (pending: Pending) => void;
  itemPath: (itemId: string, part?: string) => string;
  /** The edit and delete dialogs of an item; render them once. */
  dialogs: ReactNode;
}

/**
 * Writes on the shopping list, shared by the Shopping tab and the ingredients
 * dialog of a dish. `toastOnMark`: say where a ticked item went.
 */
function useItemActions({ view, setMarks, setView, reload }: ShoppingProps, toastOnMark: boolean): ItemActions {
  const toast = useToast();
  const [pending, setPending] = useState<Pending | null>(null);
  // The last dialog stays rendered while it closes, so its title does not jump.
  const [shown, setShown] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);

  const base = `/api/parties/${encodeURIComponent(view.party.id)}/shopping`;
  const itemPath = (itemId: string, part = "") => `${base}/${encodeURIComponent(itemId)}${part}`;

  function open(next: Pending) {
    setPending(next);
    setShown(next);
  }

  /** What to say when a write failed because the list changed meanwhile, or null. */
  function changed(error: unknown, onItem: boolean): string | null {
    if (onItem && error instanceof ApiRequestError && error.code === "not_found") return t("changed.itemGone");
    return changedMessage(error);
  }

  /** Runs a write; returns an error for the form, or null when done or when the list changed. */
  async function write(path: string, method: "POST" | "PATCH" | "PUT" | "DELETE", body?: unknown): Promise<string | null> {
    setBusy(true);
    try {
      setView(await api<ParticipantPartyResponse>(path, { method, body }));
      setPending(null);
      return null;
    } catch (error) {
      const message = changed(error, path !== base);
      if (!message) return errorMessage(error);
      setPending(null);
      toast(message, "error");
      await reload();
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function act(path: string, method: "PUT" | "DELETE") {
    const error = await write(path, method, method === "PUT" ? {} : undefined);
    if (error) toast(error, "error");
  }

  /** Marks at once on screen, then saves. Marking sets a state, so tapping twice is harmless. */
  async function mark(item: ShoppingItem, isBought: boolean) {
    setMarks((current) => ({ ...current, [item.id]: isBought }));
    try {
      setView(await api<ParticipantPartyResponse>(itemPath(item.id, "/bought"), { method: isBought ? "PUT" : "DELETE", body: {} }));
      if (isBought && toastOnMark) toast(t("shopping.moved", { name: item.name }));
    } catch (error) {
      const message = changed(error, true);
      toast(message ?? errorMessage(error), "error");
      if (message) await reload();
    } finally {
      setMarks((current) => {
        const next = { ...current };
        delete next[item.id];
        return next;
      });
    }
  }

  async function add(values: ItemValues): Promise<string | null> {
    const error = await write(base, "POST", values);
    if (!error) toast(t("shopping.added", { name: values.name }));
    return error;
  }

  const close = () => setPending(null);

  const dialogs = (
    <>
      <Dialog open={pending?.kind === "edit"} onClose={close} title={t("shopping.editTitle")}>
        {shown?.kind === "edit" ? (
          <ItemForm
            ideas={view.ideas}
            initial={{ name: shown.item.name, amount: shown.item.amount ?? "", dishId: shown.item.dish?.id ?? "" }}
            layout="dialog"
            submitLabel={t("common.save")}
            onSubmit={(values) => write(itemPath(shown.item.id), "PATCH", values)}
            onCancel={close}
          />
        ) : null}
      </Dialog>

      <ConfirmDialog
        open={pending?.kind === "delete"}
        title={t("shopping.deleteTitle", { name: shown?.item.name ?? "" })}
        confirmLabel={t("shopping.delete")}
        danger
        busy={busy}
        onClose={close}
        onConfirm={() => shown && void act(itemPath(shown.item.id), "DELETE")}
      >
        <p>{t("shopping.deleteBody")}</p>
      </ConfirmDialog>
    </>
  );

  return { busy, add, act, mark, open, itemPath, dialogs };
}

/** The Shopping tab: quick entry, items to buy by dish, what is there, and ingredients waiting for a cook. */
export function ShoppingList(props: ShoppingProps) {
  const { view, now, viewer, marks } = props;
  const { party, me } = view;
  const actions = useItemActions(props, true);
  const [showWaiting, setShowWaiting] = useState(false);
  const waitingId = useId();

  const canUse = canUseShopping(viewer, party, now) === null;
  const { toBuy, waiting, gotIt } = splitItems(withMarks(view.shopping, marks, me, now), view.ideas);
  const waitingCount = waiting.reduce((sum, group) => sum + group.items.length, 0);
  const row = (item: ShoppingItem, withDish: boolean) => (
    <ItemRow key={item.id} item={item} view={view} now={now} viewer={viewer} withDish={withDish} actions={actions} />
  );

  let emptyText = t("shopping.empty");
  if (waitingCount > 0) emptyText = t("shopping.nothingNow");
  else if (gotIt.length > 0) emptyText = t("shopping.allBought");

  return (
    <>
      {canUse ? (
        <ItemForm ideas={view.ideas} initial={EMPTY} layout="row" submitLabel={t("shopping.add")} onSubmit={actions.add} />
      ) : (
        <p className="hd-lock on-ground">{t("shopping.readOnly")}</p>
      )}

      <section className="hd-course" aria-labelledby="shopping-to-buy">
        <div className="hd-course-head on-ground">
          <h2 className="hd-heading" id="shopping-to-buy">
            {t("shopping.toBuy")}
          </h2>
        </div>
        <div className="hd-tray">
          {toBuy.length === 0 ? <p className="hd-empty">{emptyText}</p> : null}
          <Groups groups={toBuy} row={row} />
        </div>
      </section>

      {gotIt.length > 0 ? (
        <section className="hd-course" aria-labelledby="shopping-bought">
          <div className="hd-course-head on-ground">
            <h2 className="hd-heading" id="shopping-bought">
              {t("shopping.bought")}
            </h2>
          </div>
          <ul className="hd-tray">{gotIt.map((item) => row(item, true))}</ul>
        </section>
      ) : null}

      {waitingCount > 0 ? (
        <section className="hd-course" aria-labelledby="shopping-waiting">
          <div className="hd-course-head on-ground">
            <h2 className="hd-heading" id="shopping-waiting">
              {t("shopping.waiting")}
            </h2>
            <button
              type="button"
              className="hd-btn hd-btn--quiet"
              aria-expanded={showWaiting}
              aria-controls={waitingId}
              onClick={() => setShowWaiting(!showWaiting)}
            >
              {showWaiting ? t("shopping.waitingHide") : t("shopping.waitingShow", { count: waitingCount })}
            </button>
          </div>
          <p className="hd-lock hd-waiting-hint on-ground">{t("shopping.waitingHint")}</p>
          <div className="hd-tray" id={waitingId} hidden={!showWaiting}>
            <Groups groups={waiting} row={row} />
          </div>
        </section>
      ) : null}

      {actions.dialogs}
    </>
  );
}

/** Items by dish, each under the dish name as a small heading. Alone, items without a dish need no heading. */
function Groups({ groups, row }: { groups: ItemGroup[]; row: (item: ShoppingItem, withDish: boolean) => ReactNode }) {
  const headings = groups.some((group) => group.dish !== null);
  return groups.map((group) => (
    <section className="hd-group" key={group.dish?.id ?? ""}>
      {headings ? <h3 className="hd-group-name">{group.dish?.name ?? t("shopping.other")}</h3> : null}
      <ul className="hd-group-list">{group.items.map((item) => row(item, false))}</ul>
    </section>
  ));
}

interface IngredientsDialogProps extends ShoppingProps {
  open: boolean;
  /** The dish; kept while the dialog closes. */
  idea: Idea | null;
  onClose: () => void;
}

/** "Ingredients (2 of 5)": the dish's own part of the shopping list, with quick entry. */
export function IngredientsDialog({ open, idea, onClose, ...props }: IngredientsDialogProps) {
  return (
    <Dialog open={open} onClose={onClose} title={t("ingredients.title", { name: idea?.name ?? "" })}>
      {idea ? <Ingredients idea={idea} {...props} /> : null}
    </Dialog>
  );
}

function Ingredients({ idea, ...props }: ShoppingProps & { idea: Idea }) {
  const { view, now, viewer, marks } = props;
  const actions = useItemActions(props, false);
  const { items } = dishIngredients(withMarks(view.shopping, marks, view.me, now), idea.id);
  const canUse = canUseShopping(viewer, view.party, now) === null;

  return (
    <div className="hd-ingredients">
      {items.length === 0 ? <p className="hd-empty">{t("ingredients.empty")}</p> : null}
      {items.length > 0 ? (
        <ul className="hd-group-list">
          {items.map((item) => (
            <ItemRow key={item.id} item={item} view={view} now={now} viewer={viewer} withDish={false} actions={actions} />
          ))}
        </ul>
      ) : null}
      {canUse ? (
        <ItemForm
          ideas={view.ideas}
          initial={{ ...EMPTY, dishId: idea.id }}
          layout="dish"
          submitLabel={t("shopping.add")}
          onSubmit={actions.add}
        />
      ) : null}
      {actions.dialogs}
    </div>
  );
}

/** The facts the rules need about an item, with its dish's author and cooks. */
export function shoppingFacts(item: ShoppingItem, ideas: readonly Idea[]): ShoppingFacts {
  const dish = item.dish ? ideas.find((idea) => idea.id === item.dish?.id) : undefined;
  return {
    addedBy: item.addedBy.id,
    gettingBy: item.gettingBy?.id ?? null,
    boughtBy: item.boughtBy?.id ?? null,
    dish: dish ? { suggestedBy: dish.suggestedBy.id, cookIds: dish.cooks.map((cook) => cook.id) } : null,
  };
}

interface ItemRowProps {
  item: ShoppingItem;
  view: ParticipantPartyResponse;
  now: number;
  viewer: Viewer;
  /** Name the dish in the line under the name ("For Chicken adobo, ..."). */
  withDish: boolean;
  actions: ItemActions;
}

function ItemRow({ item, view, now, viewer, withDish, actions }: ItemRowProps) {
  const { party, me } = view;
  const { busy, mark, act, open, itemPath } = actions;
  const isBought = item.boughtAt !== null;
  const facts = shoppingFacts(item, view.ideas);
  const canMark = canUseShopping(viewer, party, now) === null;
  const canGet = !isBought && !item.gettingBy && canGetItem(viewer, party, facts, now) === null;
  const canDrop = !isBought && item.gettingBy !== null && canDropGetting(viewer, party, facts, now) === null;
  const canChange = canChangeItem(viewer, party, facts, now) === null;
  const gettingMine = !isBought && item.gettingBy?.id === me.id;
  // The place card of who is getting it; without one, the amount takes its place.
  const hasWho = !isBought && item.gettingBy !== null;
  const line = itemLine(item, me.id, withDish);

  const classes = ["hd-dish", "hd-item"];
  if (gettingMine) classes.push("hd-dish--mine");
  if (isBought) classes.push("hd-item--bought");

  return (
    <li className={classes.join(" ")}>
      <button
        type="button"
        role="checkbox"
        aria-checked={isBought}
        aria-label={t("shopping.check", { name: item.name })}
        className="hd-item-check"
        disabled={!canMark}
        onClick={() => void mark(item, !isBought)}
      >
        <span className="hd-item-box" aria-hidden="true">
          {isBought ? (
            <svg viewBox="0 0 24 24" focusable="false">
              <path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          ) : null}
        </span>
      </button>
      <div className="hd-item-text">
        <p className="hd-dish-name">{item.name}</p>
        {line ? <p className="hd-dish-note">{line}</p> : null}
      </div>
      {item.amount ? <p className={hasWho ? "hd-item-amount" : "hd-item-amount hd-item-amount--wide"}>{item.amount}</p> : <span aria-hidden="true" />}
      {hasWho ? (
        <div className="hd-item-who">
          <ul className="hd-places" aria-label={t("shopping.who")}>
            <li className={gettingMine ? "hd-place hd-place--small hd-place--mine" : "hd-place hd-place--small"}>
              {gettingMine ? t("party.you") : item.gettingBy?.name}
            </li>
          </ul>
        </div>
      ) : null}
      {canGet || canDrop || canChange ? (
        <div className="hd-dish-actions hd-item-actions">
          {canGet ? (
            <button type="button" className="hd-btn hd-btn--text" disabled={busy} onClick={() => void act(itemPath(item.id, "/getting"), "PUT")}>
              {t("shopping.get")}
            </button>
          ) : null}
          {canDrop ? (
            <button type="button" className="hd-btn hd-btn--text" disabled={busy} onClick={() => void act(itemPath(item.id, "/getting"), "DELETE")}>
              {gettingMine ? t("shopping.drop") : t("shopping.clear", { name: item.gettingBy?.name ?? "" })}
            </button>
          ) : null}
          {canChange ? (
            <>
              <button type="button" className="hd-btn hd-btn--text" disabled={busy} onClick={() => open({ kind: "edit", item })}>
                {t("shopping.edit")}
              </button>
              <button type="button" className="hd-btn hd-btn--text" disabled={busy} onClick={() => open({ kind: "delete", item })}>
                {t("shopping.delete")}
              </button>
            </>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

export interface ItemValues {
  name: string;
  amount: string | null;
  dishId: string | null;
}

interface ItemFormValues {
  name: string;
  amount: string;
  dishId: string;
}

const EMPTY: ItemFormValues = { name: "", amount: "", dishId: "" };

interface ItemFormProps {
  ideas: readonly Idea[];
  initial: ItemFormValues;
  /**
   * row: the quick entry above the list; dish: the quick entry in a dish's
   * ingredients, without the dish choice; dialog: editing one item.
   */
  layout: "row" | "dish" | "dialog";
  submitLabel: string;
  /** Returns an error to show in the form, or null when done. */
  onSubmit: (values: ItemValues) => Promise<string | null>;
  onCancel?: () => void;
}

/** Ingredient, amount and dish. The quick entry clears itself and returns to the ingredient after adding. */
export function ItemForm({ ideas, initial, layout, submitLabel, onSubmit, onCancel }: ItemFormProps) {
  const nameId = useId();
  const [values, setValues] = useState(initial);
  const [nameError, setNameError] = useState<string>();
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const quick = layout !== "dialog";
  const dishOptions = [{ value: "", label: t("shopping.noDish") }, ...ideas.map((idea) => ({ value: idea.id, label: idea.name }))];
  // A dish deleted meanwhile drops out of the choice.
  const dishId = dishOptions.some((option) => option.value === values.dishId) ? values.dishId : "";

  async function submit(event: FormEvent) {
    event.preventDefault();
    const name = values.name.trim();
    if (!name) {
      setNameError(t("shopping.nameRequired"));
      document.getElementById(nameId)?.focus();
      return;
    }
    setBusy(true);
    const error = await onSubmit({ name, amount: values.amount.trim() || null, dishId: dishId || null });
    setBusy(false);
    setFormError(error);
    if (!error && quick) {
      setValues({ ...EMPTY, dishId: layout === "dish" ? initial.dishId : "" });
      document.getElementById(nameId)?.focus();
    }
  }

  const formClass = { row: "hd-panel hd-shop-form", dish: "hd-shop-form hd-shop-form--dish", dialog: "hd-form" }[layout];
  const formLabel = { row: t("shopping.formTitle"), dish: t("ingredients.formTitle"), dialog: undefined }[layout];

  return (
    <form className={formClass} onSubmit={submit} noValidate aria-label={formLabel}>
      <div className={quick ? "hd-shop-fields" : "hd-form-stack"}>
        <TextField
          id={nameId}
          label={t("shopping.ingredient")}
          value={values.name}
          maxLength={LIMITS.name}
          required
          autoComplete="off"
          error={nameError}
          data-autofocus={layout === "dialog" ? true : undefined}
          onChange={(event) => {
            setValues({ ...values, name: event.target.value });
            setNameError(undefined);
          }}
        />
        <TextField
          label={t("shopping.amount")}
          value={values.amount}
          maxLength={LIMITS.amount}
          autoComplete="off"
          onChange={(event) => setValues({ ...values, amount: event.target.value })}
        />
        {layout !== "dish" ? (
          <SelectField label={t("shopping.dish")} value={dishId} options={dishOptions} onChange={(event) => setValues({ ...values, dishId: event.target.value })} />
        ) : null}
        {quick ? (
          <button type="submit" className="hd-btn hd-btn--primary hd-shop-add" disabled={busy}>
            {submitLabel}
          </button>
        ) : null}
      </div>
      {formError ? (
        <p className="hd-form-error" role="alert">
          {formError}
        </p>
      ) : null}
      {layout === "dialog" ? (
        <div className="hd-actions">
          <button type="submit" className="hd-btn hd-btn--primary" disabled={busy}>
            {submitLabel}
          </button>
          <button type="button" className="hd-btn hd-btn--quiet" onClick={onCancel}>
            {t("common.cancel")}
          </button>
        </div>
      ) : null}
    </form>
  );
}
