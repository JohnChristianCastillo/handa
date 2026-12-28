import { useEffect, useId, useState, type FormEvent, type ReactNode } from "react";
import type { Idea, ParticipantPartyResponse, PersonRef, RecipeResponse, ShoppingItem, ShoppingManyAction, ShoppingManyRequest } from "../../shared/api";
import {
  canChangeItem,
  canChangePhotoAndRecipe,
  canDropGetting,
  canGetItem,
  canUseShopping,
  LIMITS,
  type ShoppingFacts,
  type Viewer,
} from "../../shared/rules";
import { t } from "../i18n";
import { api, ApiRequestError } from "../lib/api";
import { changedMessage, errorMessage } from "../lib/errors";
import { putBack, readPasted, recipeLines, type PastedRow } from "../lib/ingredients";
import {
  dishIngredients,
  ingredientNames,
  itemLine,
  mergedLine,
  mergeItems,
  splitItems,
  withMarks,
  type ItemGroup,
  type MergedItems,
  type PendingMarks,
} from "../lib/shopping";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { Dialog } from "../components/Dialog";
import { CheckboxField, SelectField, Suggestions, TextField } from "../components/Field";
import { useToast } from "../components/Toast";
import { IngredientFields } from "./IngredientRows";
import { lengthError, pasteListHandler, PasteBox, ReadSummary, RowNotes } from "./PasteList";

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
  /** A merged row: one write on exactly these items, all or nothing. */
  many: (action: ShoppingManyAction, items: readonly ShoppingItem[]) => Promise<void>;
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
  function changed(error: unknown, onItem: boolean, several = false): string | null {
    if (onItem && error instanceof ApiRequestError && error.code === "not_found") return t(several ? "changed.itemsGone" : "changed.itemGone");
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

  /** Ticks show at once, like single items; "I'll get this" waits for the answer. */
  async function many(action: ShoppingManyAction, items: readonly ShoppingItem[]) {
    const ticking = action === "bought" || action === "notBought";
    const ids = items.map((item) => item.id);
    if (ticking) setMarks((current) => ({ ...current, ...Object.fromEntries(ids.map((id) => [id, action === "bought"])) }));
    else setBusy(true);
    try {
      const body: ShoppingManyRequest = { action, itemIds: ids };
      setView(await api<ParticipantPartyResponse>(`${base}/many`, { method: "POST", body }));
      if (action === "bought" && toastOnMark && items[0]) toast(t("shopping.moved", { name: items[0].name }));
    } catch (error) {
      const message = changed(error, true, true);
      toast(message ?? errorMessage(error), "error");
      if (message) await reload();
    } finally {
      if (ticking) {
        setMarks((current) => {
          const next = { ...current };
          for (const id of ids) delete next[id];
          return next;
        });
      } else setBusy(false);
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
            names={ingredientNames(view.shopping)}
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

  return { busy, add, act, mark, many, open, itemPath, dialogs };
}

/** The Shopping tab: quick entry, items to buy by dish, what is there, and ingredients waiting for a cook. */
export function ShoppingList(props: ShoppingProps) {
  const { view, now, viewer, marks } = props;
  const { party, me } = view;
  const actions = useItemActions(props, true);
  const [showWaiting, setShowWaiting] = useState(false);
  const [merged, setMerged] = useState(readMerge);
  const waitingId = useId();
  const names = ingredientNames(view.shopping);

  const canUse = canUseShopping(viewer, party, now) === null;
  const { toBuy, waiting, gotIt } = splitItems(withMarks(view.shopping, marks, me, now), view.ideas);
  const waitingCount = waiting.reduce((sum, group) => sum + group.items.length, 0);
  const row = (item: ShoppingItem, withDish: boolean) => (
    <ItemRow key={item.id} item={item} view={view} now={now} viewer={viewer} withDish={withDish} actions={actions} />
  );
  // One item alone needs no merged row: it names its dish instead, as the headings are gone.
  const mergedRows = (items: readonly ShoppingItem[]) =>
    mergeItems(items).map((group) =>
      group.items.length === 1 ? (
        row(group.items[0]!, true)
      ) : (
        <MergedRow key={group.key} row={group} view={view} now={now} viewer={viewer} actions={actions} />
      ),
    );

  let emptyText = t("shopping.empty");
  if (waitingCount > 0) emptyText = t("shopping.nothingNow");
  else if (gotIt.length > 0) emptyText = t("shopping.allBought");

  return (
    <>
      {canUse ? (
        <ItemForm ideas={view.ideas} names={names} initial={EMPTY} layout="row" submitLabel={t("shopping.add")} onSubmit={actions.add} />
      ) : (
        <p className="hd-lock on-ground">{t("shopping.readOnly")}</p>
      )}

      <label className="hd-check hd-merge on-ground">
        <input
          type="checkbox"
          checked={merged}
          onChange={(event) => {
            setMerged(event.target.checked);
            saveMerge(event.target.checked);
          }}
        />
        <span>{t("shopping.merge")}</span>
      </label>

      <section className="hd-course hd-course--after-merge" aria-labelledby="shopping-to-buy">
        <div className="hd-course-head on-ground">
          <h2 className="hd-heading" id="shopping-to-buy">
            {t("shopping.toBuy")}
          </h2>
        </div>
        <div className="hd-tray">
          {toBuy.length === 0 ? <p className="hd-empty">{emptyText}</p> : null}
          {merged && toBuy.length > 0 ? (
            <section className="hd-group">
              <ul className="hd-group-list">{mergedRows(toBuy.flatMap((group) => group.items))}</ul>
            </section>
          ) : (
            <Groups groups={toBuy} row={row} />
          )}
        </div>
      </section>

      {gotIt.length > 0 ? (
        <section className="hd-course" aria-labelledby="shopping-bought">
          <div className="hd-course-head on-ground">
            <h2 className="hd-heading" id="shopping-bought">
              {t("shopping.bought")}
            </h2>
          </div>
          <ul className="hd-tray">{merged ? mergedRows(gotIt) : gotIt.map((item) => row(item, true))}</ul>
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
  /** Buttons below the ingredients; not while pasted rows still wait to be added. */
  actions?: ReactNode;
}

/** "Ingredients (2 of 5)": the dish's own part of the shopping list, with quick entry. */
export function IngredientsDialog({ open, idea, onClose, actions, ...props }: IngredientsDialogProps) {
  // Read rows not added yet: closing asks first.
  const [dirty, setDirty] = useState(false);
  const [asking, setAsking] = useState(false);

  function requestClose() {
    if (dirty) setAsking(true);
    else onClose();
  }

  return (
    <>
      <Dialog open={open} onClose={requestClose} guarded={dirty} title={t("ingredients.title", { name: idea?.name ?? "" })} actions={dirty ? undefined : actions}>
        {idea ? <Ingredients idea={idea} onDirty={setDirty} {...props} /> : null}
      </Dialog>
      <ConfirmDialog
        open={open && asking}
        title={t("paste.discardTitle")}
        confirmLabel={t("paste.discard")}
        cancelLabel={t("paste.keep")}
        danger
        onClose={() => setAsking(false)}
        onConfirm={() => {
          setAsking(false);
          onClose();
        }}
      >
        <p>{t("paste.discardBody")}</p>
      </ConfirmDialog>
    </>
  );
}

interface IngredientsProps extends ShoppingProps {
  idea: Idea;
  onDirty: (dirty: boolean) => void;
}

function Ingredients({ idea, onDirty, ...props }: IngredientsProps) {
  const { view, now, viewer, marks } = props;
  const actions = useItemActions(props, false);
  const { items } = dishIngredients(withMarks(view.shopping, marks, view.me, now), idea.id);
  const canUse = canUseShopping(viewer, view.party, now) === null;
  const [pasting, setPasting] = useState(false);
  const [read, setRead] = useState<PastedRows | null>(null);

  useEffect(() => onDirty(read !== null && read.rows.length > 0), [read, onDirty]);
  useEffect(() => () => onDirty(false), [onDirty]);

  /** Reads a pasted list into rows to check, after the rows read before. */
  function readList(text: string): string | null {
    const before = read?.rows ?? [];
    // Only what the dish had before pasting counts as already on the list.
    const onList = items.map((item) => item.name);
    const result = readPasted(text, onList, LIMITS.ingredientsPerDish - items.length - before.length);
    if (result.rows.length === 0 && result.notFitting === 0) return t("paste.nothing");
    const lines = recipeLines(text);
    setRead({
      rows: [...before, ...result.rows],
      headings: [...(read?.headings ?? []), ...result.headings],
      notFitting: (read?.notFitting ?? 0) + result.notFitting,
      recipe: read?.recipe ? `${read.recipe}\n${lines}` : lines,
    });
    setPasting(false);
    return null;
  }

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
      {canUse && read ? (
        <ReadRows
          {...props}
          idea={idea}
          read={read}
          onChange={setRead}
          onPasteList={(text) => void readList(text)}
          onDone={() => setRead(null)}
        />
      ) : null}
      {canUse && !read ? (
        <ItemForm
          ideas={view.ideas}
          names={ingredientNames(view.shopping)}
          initial={{ ...EMPTY, dishId: idea.id }}
          layout="dish"
          submitLabel={t("shopping.add")}
          onSubmit={actions.add}
          onPasteList={(text) => void readList(text)}
        />
      ) : null}
      {canUse && !read ? (
        pasting ? (
          <PasteBox onRead={readList} onCancel={() => setPasting(false)} />
        ) : (
          <button type="button" className="hd-btn hd-btn--text hd-paste-open" onClick={() => setPasting(true)}>
            {t("paste.button")}
          </button>
        )
      ) : null}
      {actions.dialogs}
    </div>
  );
}

/** A pasted list after reading: rows to check, and the full lines for the recipe. */
interface PastedRows {
  rows: PastedRow[];
  headings: string[];
  notFitting: number;
  recipe: string;
}

interface ReadRowsProps extends ShoppingProps {
  idea: Idea;
  read: PastedRows;
  onChange: (read: PastedRows | null) => void;
  onPasteList: (text: string) => void;
  /** After adding: back to the quick entry. */
  onDone: () => void;
}

/** The read rows of a pasted list: nothing is saved until "Add 22 ingredients". */
function ReadRows({ idea, read, onChange, onPasteList, onDone, view, viewer, setView, reload }: ReadRowsProps) {
  const toast = useToast();
  const rowsId = useId();
  const namesId = useId();
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const facts = { suggestedBy: idea.suggestedBy.id, cookIds: idea.cooks.map((cook) => cook.id) };
  const canRecipe = canChangePhotoAndRecipe(viewer, facts) === null;
  // On when the dish has no typed recipe yet; a dish with a recipe is asked once.
  const [toRecipe, setToRecipe] = useState(!idea.hasRecipe);
  const ideaPath = `/api/parties/${encodeURIComponent(view.party.id)}/ideas/${encodeURIComponent(idea.id)}`;

  useEffect(() => {
    if (!canRecipe || !idea.hasRecipe) return;
    let live = true;
    api<RecipeResponse>(`${ideaPath}/recipe`)
      .then(({ recipe }) => live && setToRecipe(!recipe?.body))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [canRecipe, idea.hasRecipe, ideaPath]);

  const toAdd = read.rows.filter((row) => row.name.trim() && !row.duplicate);
  const blocked = read.rows.some((row) => lengthError(row));

  function setRow(index: number, row: PastedRow) {
    onChange({ ...read, rows: read.rows.map((old, i) => (i === index ? row : old)) });
  }

  function removeRow(index: number) {
    onChange({ ...read, rows: read.rows.filter((_, i) => i !== index) });
  }

  /** Puts the full lines below the recipe's text. Returns what went wrong, or null. */
  async function addToRecipe(): Promise<string | null> {
    try {
      const { recipe } = await api<RecipeResponse>(`${ideaPath}/recipe`);
      const body = recipe?.body ? `${recipe.body}\n\n${read.recipe}` : read.recipe;
      setView(await api<ParticipantPartyResponse>(`${ideaPath}/recipe`, { method: "PUT", body: { url: recipe?.url ?? null, body } }));
      return null;
    } catch (error) {
      return errorMessage(error);
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (blocked || toAdd.length === 0) return;
    setBusy(true);
    setFormError(null);
    try {
      const body = { items: toAdd.map((row) => ({ name: row.name.trim(), amount: row.amount.trim() || null, have: row.have })) };
      setView(await api<ParticipantPartyResponse>(`${ideaPath}/ingredients`, { method: "POST", body }));
    } catch (error) {
      setBusy(false);
      const changed = changedMessage(error);
      if (!changed) return setFormError(errorMessage(error));
      toast(changed, "error");
      onChange(null);
      await reload();
      return;
    }
    const recipeError = canRecipe && toRecipe && read.recipe ? await addToRecipe() : null;
    setBusy(false);
    onDone();
    if (recipeError) toast(t("paste.recipeFailed", { reason: recipeError }), "error");
    else toast(toAdd.length === 1 ? t("paste.addedOne") : t("paste.added", { n: toAdd.length }));
  }

  const n = toAdd.length;
  return (
    <form className="hd-form hd-read-rows" onSubmit={(event) => void submit(event)} noValidate aria-label={t("paste.label")}>
      <Suggestions id={namesId} names={ingredientNames(view.shopping)} />
      <ol className="hd-ingredient-rows">
        {read.rows.map((row, index) => (
          <IngredientFields
            key={index}
            id={`${rowsId}-${index}`}
            namesId={namesId}
            index={index}
            row={row}
            error={lengthError(row)}
            onChange={(next) => setRow(index, { ...row, ...next })}
            onPasteList={onPasteList}
            onRemove={() => removeRow(index)}
            notes={
              row.leftOut || row.duplicate ? (
                <RowNotes
                  row={row}
                  rowName={t("idea.ingredientN", { n: index + 1 })}
                  onPutBack={() => setRow(index, putBack(row))}
                  onAddAnyway={() => setRow(index, { ...row, duplicate: false })}
                />
              ) : undefined
            }
          />
        ))}
      </ol>
      <ReadSummary headings={read.headings} notFitting={read.notFitting} />
      {canRecipe && read.recipe ? (
        <CheckboxField
          label={t("paste.toRecipe")}
          hint={t("paste.toRecipeHint")}
          checked={toRecipe}
          onChange={(event) => setToRecipe(event.target.checked)}
        />
      ) : null}
      {formError ? (
        <p className="hd-form-error" role="alert">
          {formError}
        </p>
      ) : null}
      <div className="hd-actions">
        <button type="submit" className="hd-btn hd-btn--primary" disabled={busy || blocked || n === 0} aria-busy={busy || undefined}>
          {n === 0 ? t("paste.addNone") : n === 1 ? t("paste.addOne") : t("paste.add", { n })}
        </button>
        <button type="button" className="hd-btn hd-btn--quiet" onClick={() => onChange(null)}>
          {t("common.cancel")}
        </button>
      </div>
    </form>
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
        <CheckBox checked={isBought} />
      </button>
      <div className="hd-item-text">
        <p className="hd-dish-name">{item.name}</p>
        {line ? <p className="hd-dish-note">{line}</p> : null}
      </div>
      {item.amount ? <p className={hasWho ? "hd-item-amount" : "hd-item-amount hd-item-amount--wide"}>{item.amount}</p> : <span aria-hidden="true" />}
      {hasWho ? (
        <div className="hd-item-who">
          {item.gettingBy ? <Places people={[item.gettingBy]} meId={me.id} /> : null}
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

const MERGE_KEY = "handa.mergeShopping";
/** The choice for this visit, for when the browser keeps nothing. */
let mergeThisVisit = false;

/** "Merge the same ingredients", remembered on this device when the browser allows it. Off by default. */
function readMerge(): boolean {
  try {
    const saved = window.localStorage.getItem(MERGE_KEY);
    return saved === null ? mergeThisVisit : saved === "1";
  } catch {
    return mergeThisVisit;
  }
}

function saveMerge(on: boolean) {
  mergeThisVisit = on;
  try {
    window.localStorage.setItem(MERGE_KEY, on ? "1" : "0");
  } catch {
    // Storage is unavailable: the choice lasts until the page is closed.
  }
}

interface MergedRowProps {
  row: MergedItems;
  view: ParticipantPartyResponse;
  now: number;
  viewer: Viewer;
  actions: ItemActions;
}

/** Merged amounts this long go under the name on phones. */
const LONG_AMOUNTS = 14;

/**
 * Items with the same name as one row: the amounts one after the other and the
 * dishes they are for. Ticking and "I'll get this" act on exactly these items;
 * Edit and Delete only on the separate items, shown with "Show 2 items".
 */
function MergedRow({ row, view, now, viewer, actions }: MergedRowProps) {
  const { party, me } = view;
  const { busy, many } = actions;
  const [showItems, setShowItems] = useState(false);
  const itemsId = useId();
  const isBought = row.items.every((item) => item.boughtAt !== null);
  const open = row.items.filter((item) => item.boughtAt === null);
  const free = open.filter((item) => item.gettingBy === null);
  const mine = open.filter((item) => item.gettingBy?.id === me.id);
  const getters = [...new Map(open.flatMap((item) => (item.gettingBy ? [[item.gettingBy.id, item.gettingBy] as const] : []))).values()];
  const canMark = canUseShopping(viewer, party, now) === null;
  const canGet = free[0] !== undefined && canGetItem(viewer, party, shoppingFacts(free[0], view.ideas), now) === null;
  const canDrop =
    !canGet && mine.length > 0 && mine.every((item) => canDropGetting(viewer, party, shoppingFacts(item, view.ideas), now) === null);
  const allMine = open.length > 0 && mine.length === open.length;
  const line = mergedLine(row, me.id);

  const classes = ["hd-dish", "hd-item"];
  if (allMine) classes.push("hd-dish--mine");
  if (isBought) classes.push("hd-item--bought");
  const amountClasses = ["hd-item-amount"];
  if (getters.length === 0) amountClasses.push("hd-item-amount--wide");
  if (row.amounts.length > LONG_AMOUNTS) amountClasses.push("hd-item-amount--long");

  return (
    <li className={classes.join(" ")}>
      <button
        type="button"
        role="checkbox"
        aria-checked={isBought}
        aria-label={t("shopping.checkAll", { name: row.name, count: row.items.length })}
        className="hd-item-check"
        disabled={!canMark}
        onClick={() => void many(isBought ? "notBought" : "bought", row.items)}
      >
        <CheckBox checked={isBought} />
      </button>
      <div className="hd-item-text">
        <p className="hd-dish-name">{row.name}</p>
        {line ? <p className="hd-dish-note">{line}</p> : null}
      </div>
      {row.amounts ? <p className={amountClasses.join(" ")}>{row.amounts}</p> : <span aria-hidden="true" />}
      {getters.length > 0 ? (
        <div className="hd-item-who">
          <Places people={getters} meId={me.id} />
        </div>
      ) : null}
      <div className="hd-dish-actions hd-item-actions">
        {canGet ? (
          <button type="button" className="hd-btn hd-btn--text" disabled={busy} onClick={() => void many("getting", free)}>
            {getters.length > 0 ? t("shopping.getRest") : t("shopping.get")}
          </button>
        ) : null}
        {canDrop ? (
          <button type="button" className="hd-btn hd-btn--text" disabled={busy} onClick={() => void many("drop", mine)}>
            {t("shopping.drop")}
          </button>
        ) : null}
        <button
          type="button"
          className="hd-btn hd-btn--text"
          aria-expanded={showItems}
          aria-controls={itemsId}
          onClick={() => setShowItems(!showItems)}
        >
          {showItems ? t("shopping.hideItems") : t("shopping.showItems", { count: row.items.length })}
        </button>
      </div>
      <ul className="hd-merged-items" id={itemsId} hidden={!showItems} aria-label={t("shopping.separate", { name: row.name })}>
        {showItems
          ? row.items.map((item) => <ItemRow key={item.id} item={item} view={view} now={now} viewer={viewer} withDish actions={actions} />)
          : null}
      </ul>
    </li>
  );
}

/** Place cards of who is getting an item, a size smaller than on the dishes. */
function Places({ people, meId }: { people: readonly PersonRef[]; meId: string }) {
  return (
    <ul className="hd-places" aria-label={t("shopping.who")}>
      {people.map((person) => (
        <li key={person.id} className={person.id === meId ? "hd-place hd-place--small hd-place--mine" : "hd-place hd-place--small"}>
          {person.id === meId ? t("party.you") : person.name}
        </li>
      ))}
    </ul>
  );
}

export function CheckBox({ checked }: { checked: boolean }) {
  return (
    <span className="hd-item-box" aria-hidden="true">
      {checked ? (
        <svg viewBox="0 0 24 24" focusable="false">
          <path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      ) : null}
    </span>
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
  /** The dishes to choose from; without them there is no dish to choose, as in a kitchen. */
  ideas?: readonly Idea[];
  /** Ingredient names already used, suggested while typing. */
  names: readonly string[];
  initial?: ItemFormValues;
  /**
   * row: the quick entry above the list; dish: the quick entry in a dish's
   * ingredients, without the dish choice; dialog: editing one item.
   */
  layout: "row" | "dish" | "dialog";
  submitLabel: string;
  /** Returns an error to show in the form, or null when done. */
  onSubmit: (values: ItemValues) => Promise<string | null>;
  onCancel?: () => void;
  /** Text of two or more lines pasted into the ingredient is read as a list. */
  onPasteList?: (text: string) => void;
}

/** Ingredient, amount and dish. The quick entry clears itself and returns to the ingredient after adding. */
export function ItemForm({ ideas, names, initial = EMPTY, layout, submitLabel, onSubmit, onCancel, onPasteList }: ItemFormProps) {
  const nameId = useId();
  const namesId = useId();
  const [values, setValues] = useState(initial);
  const [nameError, setNameError] = useState<string>();
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const quick = layout !== "dialog";
  const dishOptions = [{ value: "", label: t("shopping.noDish") }, ...(ideas ?? []).map((idea) => ({ value: idea.id, label: idea.name }))];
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

  const formClass = { row: ideas ? "hd-panel hd-shop-form" : "hd-panel hd-shop-form hd-shop-form--short", dish: "hd-shop-form hd-shop-form--dish", dialog: "hd-form" }[layout];
  const formLabel = { row: t("shopping.formTitle"), dish: t("ingredients.formTitle"), dialog: undefined }[layout];

  return (
    <form className={formClass} onSubmit={submit} noValidate aria-label={formLabel}>
      <Suggestions id={namesId} names={names} />
      <div className={quick ? "hd-shop-fields" : "hd-form-stack"}>
        <TextField
          id={nameId}
          label={t("shopping.ingredient")}
          value={values.name}
          maxLength={LIMITS.name}
          required
          autoComplete="off"
          list={namesId}
          error={nameError}
          data-autofocus={layout === "dialog" ? true : undefined}
          onChange={(event) => {
            setValues({ ...values, name: event.target.value });
            setNameError(undefined);
          }}
          onPaste={pasteListHandler(onPasteList)}
        />
        <TextField
          label={t("shopping.amount")}
          value={values.amount}
          maxLength={LIMITS.amount}
          autoComplete="off"
          onChange={(event) => setValues({ ...values, amount: event.target.value })}
        />
        {ideas && layout !== "dish" ? (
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
