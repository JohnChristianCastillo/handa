import { useId, useState, type FormEvent } from "react";
import type { Idea, ParticipantPartyResponse, ShoppingItem } from "../../shared/api";
import { canChangeItem, canDropGetting, canGetItem, canUseShopping, LIMITS, type Viewer } from "../../shared/rules";
import { t } from "../i18n";
import { api, ApiRequestError } from "../lib/api";
import { changedMessage, errorMessage } from "../lib/errors";
import { itemLine, splitItems, withMarks, type PendingMarks } from "../lib/shopping";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { Dialog } from "../components/Dialog";
import { SelectField, TextField } from "../components/Field";
import { useToast } from "../components/Toast";

interface ShoppingListProps {
  view: ParticipantPartyResponse;
  now: number;
  viewer: Viewer;
  marks: PendingMarks;
  setMarks: (update: (marks: PendingMarks) => PendingMarks) => void;
  setView: (view: ParticipantPartyResponse) => void;
  reload: () => Promise<void>;
}

type Pending = { kind: "edit"; item: ShoppingItem } | { kind: "delete"; item: ShoppingItem };

/** The Shopping tab: quick entry, items still to buy, and what was bought. */
export function ShoppingList({ view, now, viewer, marks, setMarks, setView, reload }: ShoppingListProps) {
  const { party, me } = view;
  const toast = useToast();
  const [pending, setPending] = useState<Pending | null>(null);
  const [shown, setShown] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);

  const base = `/api/parties/${encodeURIComponent(party.id)}/shopping`;
  const itemPath = (itemId: string, part = "") => `${base}/${encodeURIComponent(itemId)}${part}`;
  const canUse = canUseShopping(viewer, party, now) === null;
  const { toBuy, bought } = splitItems(withMarks(view.shopping, marks, me, now));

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
      if (isBought) toast(t("shopping.moved", { name: item.name }));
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

  return (
    <>
      {canUse ? (
        <ItemForm ideas={view.ideas} initial={EMPTY} layout="row" submitLabel={t("shopping.add")} onSubmit={add} />
      ) : (
        <p className="hd-lock on-ground">{t("shopping.readOnly")}</p>
      )}

      <section className="hd-course" aria-labelledby="shopping-to-buy">
        <div className="hd-course-head on-ground">
          <h2 className="hd-heading" id="shopping-to-buy">
            {t("shopping.toBuy")}
          </h2>
        </div>
        <ul className="hd-tray">
          {toBuy.length === 0 ? (
            <li className="hd-empty">{bought.length === 0 ? t("shopping.empty") : t("shopping.allBought")}</li>
          ) : null}
          {toBuy.map((item) => (
            <ItemRow key={item.id} item={item} view={view} now={now} viewer={viewer} busy={busy} onMark={mark} onAct={act} onOpen={open} itemPath={itemPath} />
          ))}
        </ul>
      </section>

      {bought.length > 0 ? (
        <section className="hd-course" aria-labelledby="shopping-bought">
          <div className="hd-course-head on-ground">
            <h2 className="hd-heading" id="shopping-bought">
              {t("shopping.bought")}
            </h2>
          </div>
          <ul className="hd-tray">
            {bought.map((item) => (
              <ItemRow key={item.id} item={item} view={view} now={now} viewer={viewer} busy={busy} onMark={mark} onAct={act} onOpen={open} itemPath={itemPath} />
            ))}
          </ul>
        </section>
      ) : null}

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
}

interface ItemRowProps {
  item: ShoppingItem;
  view: ParticipantPartyResponse;
  now: number;
  viewer: Viewer;
  busy: boolean;
  onMark: (item: ShoppingItem, bought: boolean) => void;
  onAct: (path: string, method: "PUT" | "DELETE") => void;
  onOpen: (pending: Pending) => void;
  itemPath: (itemId: string, part?: string) => string;
}

function ItemRow({ item, view, now, viewer, busy, onMark, onAct, onOpen, itemPath }: ItemRowProps) {
  const { party, me } = view;
  const isBought = item.boughtAt !== null;
  const facts = { addedBy: item.addedBy.id, gettingBy: item.gettingBy?.id ?? null, boughtBy: item.boughtBy?.id ?? null };
  const canMark = canUseShopping(viewer, party, now) === null;
  const canGet = !isBought && !item.gettingBy && canGetItem(viewer, party, facts, now) === null;
  const canDrop = !isBought && item.gettingBy !== null && canDropGetting(viewer, party, facts, now) === null;
  const canChange = canChangeItem(viewer, party, facts, now) === null;
  const gettingMine = !isBought && item.gettingBy?.id === me.id;
  // The place card or "I'll get this"; without either, the amount takes its place.
  const hasWho = (!isBought && item.gettingBy !== null) || canGet;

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
        onClick={() => onMark(item, !isBought)}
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
        <p className="hd-dish-note">{itemLine(item, me.id)}</p>
      </div>
      {item.amount ? <p className={hasWho ? "hd-item-amount" : "hd-item-amount hd-item-amount--wide"}>{item.amount}</p> : <span aria-hidden="true" />}
      {hasWho ? (
        <div className="hd-item-who">
          {!isBought && item.gettingBy ? (
            <ul className="hd-places" aria-label={t("shopping.who")}>
              <li className={gettingMine ? "hd-place hd-place--small hd-place--mine" : "hd-place hd-place--small"}>
                {gettingMine ? t("party.you") : item.gettingBy.name}
              </li>
            </ul>
          ) : null}
          {canGet ? (
            <button type="button" className="hd-btn hd-btn--text" disabled={busy} onClick={() => onAct(itemPath(item.id, "/getting"), "PUT")}>
              {t("shopping.get")}
            </button>
          ) : null}
        </div>
      ) : null}
      {canDrop || canChange ? (
        <div className="hd-dish-actions hd-item-actions">
          {canDrop ? (
            <button type="button" className="hd-btn hd-btn--text" disabled={busy} onClick={() => onAct(itemPath(item.id, "/getting"), "DELETE")}>
              {gettingMine ? t("shopping.drop") : t("shopping.clear", { name: item.gettingBy?.name ?? "" })}
            </button>
          ) : null}
          {canChange ? (
            <>
              <button type="button" className="hd-btn hd-btn--text" disabled={busy} onClick={() => onOpen({ kind: "edit", item })}>
                {t("shopping.edit")}
              </button>
              <button type="button" className="hd-btn hd-btn--text" disabled={busy} onClick={() => onOpen({ kind: "delete", item })}>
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
  /** row: the quick entry above the list; dialog: editing one item. */
  layout: "row" | "dialog";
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
    if (!error && layout === "row") {
      setValues(EMPTY);
      document.getElementById(nameId)?.focus();
    }
  }

  return (
    <form className={layout === "row" ? "hd-panel hd-shop-form" : "hd-form"} onSubmit={submit} noValidate aria-label={layout === "row" ? t("shopping.formTitle") : undefined}>
      <div className={layout === "row" ? "hd-shop-fields" : "hd-form-stack"}>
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
        <SelectField label={t("shopping.dish")} value={dishId} options={dishOptions} onChange={(event) => setValues({ ...values, dishId: event.target.value })} />
        {layout === "row" ? (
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
