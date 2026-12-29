import { useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router";
import type { Idea, ParticipantPartyResponse, SaveDishResponse } from "../../shared/api";
import {
  canAddIdea,
  canChangeIdea,
  canChangePhotoAndRecipe,
  canClaim,
  canUnclaim,
  offersIngredients,
  partyPhase,
  type Course,
  type Viewer,
} from "../../shared/rules";
import { t } from "../i18n";
import { api, ApiRequestError, apiPath, upload } from "../lib/api";
import { formatWhen } from "../lib/dates";
import { changedMessage, errorMessage } from "../lib/errors";
import { ideasByCourse, moveItem, stillOpenSentence, withCourseOrder } from "../lib/party";
import { photoForm, photoUrl, preparePhoto, type PreparedPhoto } from "../lib/photo";
import { deleteIngredientsText, dishIngredients, ingredientNames, toBuyCount, withMarks, type PendingMarks } from "../lib/shopping";
import { useApiData, useNow } from "../lib/useApiData";
import { Columns } from "../components/Columns";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { Dialog } from "../components/Dialog";
import { HandleIcon, useDragOrder } from "../components/DragOrder";
import { LoadError } from "../components/LoadError";
import { PhotoButton, PhotoView } from "../components/Photo";
import { useToast } from "../components/Toast";
import { getTheme, hasColumns } from "../themes";
import { ChooseRecipeDialog } from "./AddFromRecipe";
import { IdeaForm, type IdeaValues } from "./IdeaForm";
import { Loading, Message, OpenShell, Shell, SignedOut } from "./Shell";
import { DishDialog, type DishPart } from "./DishDialog";
import { PhotoRecipeDialog, type RecipeValues } from "./Recipe";
import { ShoppingList } from "./ShoppingList";

export type PartyTab = "dishes" | "shopping";

/** `/p/:partyId`: the laid table; `/p/:partyId/shopping`: the shared shopping list. */
export function PartyPage({ tab }: { tab: PartyTab }) {
  const { partyId = "" } = useParams();
  const { state, reload, setData } = useApiData<ParticipantPartyResponse>(apiPath`/api/parties/${partyId}`);

  if (state.status === "loading") {
    return (
      <Shell area="parties">
        <Loading />
      </Shell>
    );
  }
  if (state.status === "error") {
    const code = state.error instanceof ApiRequestError ? state.error.code : "";
    if (code === "not_logged_in") {
      return (
        <Shell visitor={null}>
          <SignedOut />
        </Shell>
      );
    }
    if (code === "not_found") {
      return (
        <OpenShell>
          <Message title={t("party.notFoundTitle")}>
            <p>{t("party.notFound")}</p>
          </Message>
        </OpenShell>
      );
    }
    return (
      <Shell>
        <LoadError message={errorMessage(state.error)} />
      </Shell>
    );
  }
  return <PartyBoard tab={tab} view={state.data} reload={reload} setView={setData} />;
}

type Pending =
  | { kind: "add"; course: Course }
  | { kind: "edit"; idea: Idea }
  | { kind: "late"; idea: Idea }
  | { kind: "backOut"; idea: Idea }
  | { kind: "delete"; idea: Idea }
  | { kind: "removePhoto"; idea: Idea }
  | { kind: "photoRecipe"; idea: Idea };

interface BoardProps {
  tab: PartyTab;
  view: ParticipantPartyResponse;
  reload: () => Promise<void>;
  setView: (view: ParticipantPartyResponse) => void;
}

function PartyBoard({ tab, view, reload, setView }: BoardProps) {
  const { party, ideas, me } = view;
  const now = useNow(view.now);
  const toast = useToast();
  const [pending, setPending] = useState<Pending | null>(null);
  // The last dialog stays rendered while it closes, so its title does not jump.
  const [shown, setShown] = useState<Pending | null>(null);
  // The dish window. It stays open under the questions and forms that start from it.
  const [dish, setDish] = useState<{ idea: Idea; part: DishPart | null } | null>(null);
  const [dishOpen, setDishOpen] = useState(false);
  const [recipeVersion, setRecipeVersion] = useState(0);
  const recipeSaved = () => setRecipeVersion((version) => version + 1);
  // "Choose from my recipes", over the add form, which keeps what was typed.
  const [choosing, setChoosing] = useState(false);
  const [busy, setBusy] = useState(false);
  // Shopping marks shown before the server answers; kept here so the tab number follows them too.
  const [marks, setMarks] = useState<PendingMarks>({});
  // The idea whose photo is shown large, the idea whose photo is uploading, and an error to show on the large photo.
  const [viewing, setViewing] = useState<string | null>(null);
  const [uploading, setUploading] = useState<string | null>(null);
  const [photoError, setPhotoError] = useState<string | null>(null);
  // The course whose order the host is changing, what was last moved (for screen
  // readers), and the move button to focus again after its row moved.
  const [ordering, setOrdering] = useState<Course | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const refocus = useRef<{ id: string; down: boolean } | null>(null);
  const moveSeq = useRef(0);

  const viewer: Viewer = { kind: "guest", personId: me.id, isHost: view.meIsHost };
  const phase = partyPhase(party, now);
  const items = withMarks(view.shopping, marks, me, now);
  const shoppingProps = { view, now, viewer, marks, setMarks, setView, reload };
  const base = apiPath`/api/parties/${party.id}`;
  const ideaPath = (ideaId: string, claim = false) => `${base}/ideas/${encodeURIComponent(ideaId)}${claim ? "/claim" : ""}`;

  const photoPath = (ideaId: string) => `${ideaPath(ideaId)}/photo`;
  const recipePath = (ideaId: string) => `${ideaPath(ideaId)}/recipe`;
  const ideaFacts = (idea: Idea) => ({ suggestedBy: idea.suggestedBy.id, cookIds: idea.cooks.map((cook) => cook.id) });
  const viewed = viewing ? ideas.find((idea) => idea.id === viewing && idea.photoId !== null) : undefined;

  const orderList = ordering ? ideas.filter((idea) => idea.course === ordering) : [];
  const drag = useDragOrder(
    orderList.map((idea) => idea.id),
    (from, to) => void move(orderList, from, to),
  );

  // A row that moved is put back in the DOM, which drops focus: return it to the same button,
  // or to the other one when the row reached the top or the bottom.
  useEffect(() => {
    const target = refocus.current;
    if (!target) return;
    refocus.current = null;
    const row = drag.listRef.current?.querySelector(`:scope > [data-order-id="${CSS.escape(target.id)}"]`);
    const buttons = Array.from(row?.querySelectorAll<HTMLButtonElement>("button[data-move]") ?? []);
    const wanted = buttons.find((button) => button.dataset["move"] === (target.down ? "down" : "up") && !button.disabled);
    (wanted ?? buttons.find((button) => !button.disabled))?.focus();
  }, [ideas, drag.listRef]);

  /**
   * Moves one dish within its course: shown at once, saved at once. Only the
   * answer to the latest move is shown, so quick moves never jump back.
   */
  async function move(list: Idea[], from: number, to: number) {
    const moved = list[from];
    if (!moved || to < 0 || to >= list.length || from === to) return;
    const next = moveItem(list, from, to);
    setAnnouncement(t("order.moved", { name: moved.name, position: to + 1, total: next.length }));
    setView({ ...view, ideas: withCourseOrder(ideas, moved.course, next) });
    const seq = ++moveSeq.current;
    try {
      const saved = await api<ParticipantPartyResponse>(`${base}/order`, {
        method: "PUT",
        body: { course: moved.course, ids: next.map((idea) => idea.id) },
      });
      if (seq === moveSeq.current) setView(saved);
    } catch (error) {
      toast(changedMessage(error) ?? errorMessage(error), "error");
      await reload();
    }
  }

  function moveByButton(list: Idea[], index: number, down: boolean) {
    const idea = list[index];
    if (!idea) return;
    refocus.current = { id: idea.id, down };
    void move(list, index, index + (down ? 1 : -1));
  }

  function open(next: Pending) {
    setPending(next);
    setShown(next);
  }

  /** Runs a write. When the party changed meanwhile, says what changed and shows the current state. */
  async function write(path: string, method: "POST" | "PATCH" | "DELETE", body?: unknown): Promise<string | null> {
    setBusy(true);
    try {
      setView(await api<ParticipantPartyResponse>(path, { method, body }));
      setPending(null);
      return null;
    } catch (error) {
      const changed = changedMessage(error);
      if (!changed) return errorMessage(error);
      setPending(null);
      toast(changed, "error");
      await reload();
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function writeAndToast(path: string, method: "POST" | "DELETE") {
    const error = await write(path, method, method === "POST" ? {} : undefined);
    if (error) {
      setPending(null);
      toast(error, "error");
    }
  }

  /** Copies a dish to my own recipes. Nothing changes in the party. */
  async function saveToRecipes({ id, name }: Idea) {
    setBusy(true);
    try {
      const { photoFailed } = await api<SaveDishResponse>(`${ideaPath(id)}/save`, { method: "POST" });
      if (photoFailed) toast(t("recipes.savedWithoutPhoto", { name }), "error");
      else toast(t("recipes.copied", { name }));
    } catch (error) {
      const changed = changedMessage(error);
      toast(changed ?? errorMessage(error), "error");
      if (changed) await reload();
    } finally {
      setBusy(false);
    }
  }

  function take(idea: Idea) {
    if (phase === "locked") open({ kind: "late", idea });
    else void writeAndToast(ideaPath(idea.id, true), "POST");
  }

  /** Uploads a prepared photo. Returns what went wrong, or null when it is saved. */
  async function sendPhoto(ideaId: string, photo: PreparedPhoto): Promise<string | null> {
    try {
      setView(await upload<ParticipantPartyResponse>(photoPath(ideaId), photoForm(photo)));
      return null;
    } catch (error) {
      const changed = changedMessage(error);
      if (changed) void reload();
      return changed ?? errorMessage(error);
    }
  }

  /**
   * The message for a failed save in the photo and recipe dialog. When the
   * dish changed meanwhile: closes the dialog, says what changed, reloads and returns "".
   */
  function dialogError(error: unknown): string {
    const changed = changedMessage(error);
    if (!changed) return errorMessage(error);
    setPending(null);
    toast(changed, "error");
    void reload();
    return "";
  }

  async function saveRecipe(ideaId: string, recipe: RecipeValues): Promise<string | null> {
    try {
      setView(await api<ParticipantPartyResponse>(recipePath(ideaId), { method: "PUT", body: recipe }));
      recipeSaved();
      return null;
    } catch (error) {
      return dialogError(error);
    }
  }

  /** The full lines of a list pasted into the add form, as the new dish's recipe. Returns what went wrong. */
  async function sendPastedRecipe(ideaId: string, body: string): Promise<string | null> {
    try {
      setView(await api<ParticipantPartyResponse>(recipePath(ideaId), { method: "PUT", body: { url: null, body } }));
      return null;
    } catch (error) {
      return errorMessage(error);
    }
  }

  async function savePhoto(ideaId: string, photo: PreparedPhoto): Promise<string | null> {
    try {
      setView(await upload<ParticipantPartyResponse>(photoPath(ideaId), photoForm(photo)));
      return null;
    } catch (error) {
      return dialogError(error);
    }
  }

  /** "Change photo" in the large view: makes both sizes of the chosen file and uploads them. One upload at a time. */
  async function choosePhoto(ideaId: string, file: File): Promise<string | null> {
    if (uploading) return null;
    setUploading(ideaId);
    try {
      const photo = await preparePhoto(file);
      return photo ? await sendPhoto(ideaId, photo) : t("photo.unreadable");
    } finally {
      setUploading(null);
    }
  }

  /**
   * Saves the idea, then its photo if one was chosen. When only the photo fails,
   * the dish stays saved and a message says so.
   */
  async function submitIdea(values: IdeaValues): Promise<string | null> {
    const note = values.note || null;
    const editing = pending?.kind === "edit" ? pending.idea : null;
    const before = new Set(ideas.map((idea) => idea.id));
    const ingredients = values.ingredients.map((row) => ({ name: row.name, amount: row.amount || null, have: row.have }));
    setBusy(true);
    try {
      const next = editing
        ? await api<ParticipantPartyResponse>(ideaPath(editing.id), { method: "PATCH", body: { name: values.name, course: values.course, note } })
        : await api<ParticipantPartyResponse>(`${base}/ideas`, {
            method: "POST",
            body: { name: values.name, course: values.course, note, claim: values.claim, ingredients },
          });
      setView(next);
      // The new idea is the one of mine with this name that was not there before.
      const ideaId = editing?.id ?? next.ideas.find((idea) => !before.has(idea.id) && idea.suggestedBy.id === me.id && idea.name === values.name)?.id;
      const photoError = values.photo ? (ideaId ? await sendPhoto(ideaId, values.photo) : t("error.generic")) : null;
      const recipeError = values.recipe ? (ideaId ? await sendPastedRecipe(ideaId, values.recipe) : t("error.generic")) : null;
      setPending(null);
      if (photoError) toast(t("photo.savedWithout", { name: values.name, reason: photoError }), "error");
      if (recipeError) toast(t("paste.recipeFailedIdea", { name: values.name, reason: recipeError }), "error");
      if (!photoError && !recipeError && !editing) toast(t("idea.added", { name: values.name }));
      return null;
    } catch (error) {
      const changed = changedMessage(error);
      if (!changed) return errorMessage(error);
      setPending(null);
      toast(changed, "error");
      await reload();
      return null;
    } finally {
      setBusy(false);
    }
  }

  const close = () => setPending(null);
  const confirmIdea = shown && shown.kind !== "add" ? shown.idea : null;
  // The dialog's dish as it is now, so a rename or a new photo shows at once.
  const shownIdea = confirmIdea ? (ideas.find((idea) => idea.id === confirmIdea.id) ?? confirmIdea) : null;
  const confirmIngredients = confirmIdea ? dishIngredients(items, confirmIdea.id).items : [];

  function openDish(idea: Idea, part: DishPart | null = null) {
    setDish({ idea, part });
    setDishOpen(true);
  }

  // The window's dish as it is now. Gone (deleted here or by someone else) closes the window.
  const dishNow = dish ? ideas.find((idea) => idea.id === dish.idea.id) : undefined;
  const windowDish = dishNow ?? dish?.idea ?? null;

  /** What this person may do with a dish. */
  function rights(idea: Idea) {
    const facts = ideaFacts(idea);
    const mine = idea.cooks.some((cook) => cook.id === me.id);
    const { items: list, have } = dishIngredients(items, idea.id);
    return {
      mine,
      have,
      total: list.length,
      canTake: !mine && canClaim(viewer, party, now) === null,
      canBackOut: mine && canUnclaim(viewer, party, now) === null,
      canChange: canChangeIdea(viewer, party, facts, now) === null,
      canChangeExtras: canChangePhotoAndRecipe(viewer, facts) === null,
      showIngredients: list.length > 0 || offersIngredients(viewer, party, facts, now),
    };
  }

  function nameTags(idea: Idea) {
    return (
      <ul className="hd-places" aria-label={t("party.cooks")}>
        {idea.cooks.map((cook) => (
          <li key={cook.id} className={cook.id === me.id ? "hd-place hd-place--mine" : "hd-place"}>
            {cook.id === me.id ? t("party.you") : cook.name}
          </li>
        ))}
        {idea.cooks.length === 0 ? <li className="hd-place hd-place--open">{t("party.nobody")}</li> : null}
      </ul>
    );
  }

  function dishWindow(idea: Idea) {
    const can = rights(idea);
    return {
      showIngredients: can.showIngredients,
      who: (
        <>
          {nameTags(idea)}
          {can.canTake ? (
            <button type="button" className="hd-btn hd-btn--primary" disabled={busy} onClick={() => take(idea)}>
              {t(idea.cooks.length === 0 ? "party.take" : "party.together")}
            </button>
          ) : null}
          {can.canBackOut ? (
            <button type="button" className="hd-btn hd-btn--text" disabled={busy} onClick={() => open({ kind: "backOut", idea })}>
              {t("party.backOut")}
            </button>
          ) : null}
        </>
      ),
      recipeActions: can.canChangeExtras ? (
        <button type="button" className="hd-btn hd-btn--text" disabled={uploading !== null} onClick={() => open({ kind: "photoRecipe", idea })}>
          {t(idea.photoId === null && !idea.hasRecipe ? "recipe.add" : "recipe.edit")}
        </button>
      ) : null,
      actions:
        (view.kitchen && (idea.hasRecipe || can.total > 0)) || can.canChange ? (
          <>
            {view.kitchen && (idea.hasRecipe || can.total > 0) ? (
              <button type="button" className="hd-btn hd-btn--text" disabled={busy} onClick={() => void saveToRecipes(idea)}>
                {t("recipes.saveDish")}
              </button>
            ) : null}
            {can.canChange ? (
              <>
                <button type="button" className="hd-btn hd-btn--text" disabled={busy} onClick={() => open({ kind: "edit", idea })}>
                  {t("party.editDish")}
                </button>
                <button type="button" className="hd-btn hd-btn--text" disabled={busy} onClick={() => open({ kind: "delete", idea })}>
                  {t("party.deleteDish")}
                </button>
              </>
            ) : null}
          </>
        ) : null,
    };
  }

  return (
    <Shell theme={party.theme} art="party" visitor={view} area="parties">
      <div className="on-ground">
        <h1 className="hd-title">{party.name}</h1>
        <p className="hd-when">{formatWhen(party.startsAt, now)}</p>
        <p className="hd-lock">
          {phase === "open" ? t("party.lockOpen", { date: formatWhen(party.lockAt, now) }) : null}
          {phase === "locked" ? t("party.locked") : null}
          {phase === "over" ? t("party.over") : null}
        </p>
        {tab === "dishes" && phase !== "over" ? <p className="hd-gaps">{stillOpenSentence(ideas)}</p> : null}
      </div>

      <PartyTabs partyId={party.id} tab={tab} toBuy={toBuyCount(items, ideas)} />

      {tab === "shopping" ? <ShoppingList {...shoppingProps} /> : null}

      {tab === "dishes" ? (
        <Columns
          single={!hasColumns(getTheme(party.theme))}
          right={(index) => index % 2 === 1}
          cards={ideasByCourse(ideas).map(([course, list]) => {
            const isOrdering = ordering === course && list.length > 1;
            return (
              <section className="hd-course hd-course--dishes" key={course} aria-labelledby={`course-${course}`}>
                <div className="hd-course-head on-ground">
                  <h2 className="hd-heading" id={`course-${course}`}>
                    {t(`course.${course}`)}
                  </h2>
                  <div className="hd-course-actions">
                    {view.meIsHost && list.length > 1 ? (
                      <button type="button" className="hd-btn hd-btn--text" onClick={() => setOrdering(isOrdering ? null : course)}>
                        {isOrdering ? t("order.done") : t("order.change")}
                      </button>
                    ) : null}
                    {!isOrdering && canAddIdea(viewer, party, now) === null ? (
                      <button type="button" className="hd-btn hd-btn--quiet" onClick={() => open({ kind: "add", course })}>
                        {t("party.addIdea")}
                      </button>
                    ) : null}
                  </div>
                </div>
                {isOrdering ? (
                  <ul className="hd-tray hd-tray--ordering" ref={drag.listRef}>
                    {list.map((idea, index) => {
                      const mine = idea.cooks.some((cook) => cook.id === me.id);
                      const dragged = drag.drag?.id === idea.id;
                      const classes = ["hd-dish", "hd-dish--ordering"];
                      if (mine) classes.push("hd-dish--mine");
                      if (dragged) classes.push("hd-dish--dragged");
                      if (drag.line?.id === idea.id) classes.push(drag.line.after ? "hd-drop-after" : "hd-drop-before");
                      return (
                        <li
                          className={classes.join(" ")}
                          key={idea.id}
                          data-order-id={idea.id}
                          style={dragged ? { transform: `translateY(${drag.drag?.dy ?? 0}px)` } : undefined}
                        >
                          <span className="hd-handle" aria-hidden="true" {...drag.handleProps(idea.id)}>
                            <HandleIcon />
                          </span>
                          <div className="hd-dish-main">
                            {idea.photoId ? (
                              <span className="hd-plate hd-plate--preview">
                                <img src={photoUrl(party.id, idea.photoId, "thumb")} alt="" decoding="async" />
                              </span>
                            ) : null}
                            <div>
                              <h3 className="hd-dish-name">{idea.name}</h3>
                              {idea.note ? <p className="hd-dish-note">{idea.note}</p> : null}
                            </div>
                          </div>
                          <div className="hd-move">
                            <button
                              type="button"
                              className="hd-btn hd-btn--text"
                              data-move="up"
                              disabled={index === 0}
                              onClick={() => moveByButton(list, index, false)}
                            >
                              {t("order.up")}
                              <span className="hd-visually-hidden">: {idea.name}</span>
                            </button>
                            <button
                              type="button"
                              className="hd-btn hd-btn--text"
                              data-move="down"
                              disabled={index === list.length - 1}
                              onClick={() => moveByButton(list, index, true)}
                            >
                              {t("order.down")}
                              <span className="hd-visually-hidden">: {idea.name}</span>
                            </button>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <ul className="hd-tray">
                    {list.length === 0 ? (
                      <li className="hd-empty">
                        <span>{t(`courseEmpty.${course}`)}</span>
                        {canAddIdea(viewer, party, now) === null ? <span> {t("party.emptyAdd")}</span> : null}
                      </li>
                    ) : null}
                    {list.map((idea) => {
                      const can = rights(idea);
                      const classes = ["hd-dish", "hd-dish--party"];
                      if (can.mine) classes.push("hd-dish--mine");
                      if (idea.cooks.length === 0) classes.push("hd-dish--open");
                      return (
                        <li className={classes.join(" ")} key={idea.id}>
                          <div className="hd-dish-main">
                            {idea.photoId ? (
                              <button
                                type="button"
                                className="hd-plate"
                                aria-label={t("photo.show", { name: idea.name })}
                                onClick={() => {
                                  setPhotoError(null);
                                  setViewing(idea.id);
                                }}
                              >
                                <img src={photoUrl(party.id, idea.photoId, "thumb")} alt="" loading="lazy" decoding="async" />
                              </button>
                            ) : null}
                            <div>
                              <h3 className="hd-dish-name">{idea.name}</h3>
                              <p className="hd-dish-note">
                                {idea.note ? `${idea.note} ` : ""}
                                {idea.suggestedBy.id === me.id ? t("party.suggestedByYou") : t("party.suggestedBy", { name: idea.suggestedBy.name })}
                              </p>
                            </div>
                          </div>
                          {nameTags(idea)}
                          <div className="hd-dish-actions">
                            {can.canTake && idea.cooks.length === 0 ? (
                              <button type="button" className="hd-btn hd-btn--primary" disabled={busy} onClick={() => take(idea)}>
                                {t("party.take")}
                              </button>
                            ) : null}
                            {can.total > 0 ? (
                              <button type="button" className="hd-btn hd-btn--text hd-dish-shortcut" onClick={() => openDish(idea, "ingredients")}>
                                {t("ingredients.button", { have: can.have, total: can.total })}
                              </button>
                            ) : null}
                            {idea.hasRecipe ? (
                              <button type="button" className="hd-btn hd-btn--text hd-dish-shortcut" onClick={() => openDish(idea, "recipe")}>
                                {t("recipe.button")}
                              </button>
                            ) : null}
                            <button type="button" className="hd-btn hd-btn--text hd-dish-more" aria-label={t("party.moreFor", { name: idea.name })} onClick={() => openDish(idea)}>
                              {t("party.more")}
                            </button>
                          </div>
                      </li>
                    );
                  })}
                </ul>
                )}
              </section>
            );
          })}
        />
      ) : null}

      <p className="hd-visually-hidden" aria-live="polite">
        {announcement}
      </p>

      <DishDialog
        open={dishOpen && dishNow !== undefined}
        idea={windowDish}
        part={dish?.part ?? null}
        shopping={shoppingProps}
        recipePath={windowDish ? recipePath(windowDish.id) : ""}
        recipeVersion={recipeVersion}
        onRecipeSaved={recipeSaved}
        {...(windowDish ? dishWindow(windowDish) : { who: null, showIngredients: false, recipeActions: null, actions: null })}
        onClose={() => setDishOpen(false)}
      />

      <Dialog
        open={pending?.kind === "add" || pending?.kind === "edit"}
        onClose={close}
        title={shown?.kind === "edit" ? t("idea.editTitle") : t("idea.addTitle")}
      >
        {shown?.kind === "add" || shown?.kind === "edit" ? (
          <IdeaForm
            initial={
              shown.kind === "edit"
                ? { name: shown.idea.name, course: shown.idea.course, note: shown.idea.note ?? "", claim: false, ingredients: [], photo: null }
                : { name: "", course: shown.course, note: "", claim: false, ingredients: [], photo: null }
            }
            withClaim={shown.kind === "add"}
            locked={phase === "locked"}
            submitLabel={shown.kind === "edit" ? t("common.save") : t("idea.add")}
            onSubmit={submitIdea}
            onCancel={close}
            names={ingredientNames(view.shopping)}
            currentPhoto={shown.kind === "edit" && shown.idea.photoId ? photoUrl(party.id, shown.idea.photoId, "thumb") : null}
            onChooseRecipe={shown.kind === "add" && view.kitchen ? () => setChoosing(true) : undefined}
          />
        ) : null}
      </Dialog>

      <ChooseRecipeDialog
        open={choosing}
        party={party}
        now={now}
        onClose={() => setChoosing(false)}
        onAdded={(next) => {
          setView(next);
          setChoosing(false);
          setPending(null);
        }}
      />

      <ConfirmDialog
        open={pending?.kind === "late"}
        title={t("confirm.lateTitle", { name: confirmIdea?.name ?? "" })}
        confirmLabel={t("confirm.lateYes")}
        busy={busy}
        onClose={close}
        onConfirm={() => confirmIdea && void writeAndToast(ideaPath(confirmIdea.id, true), "POST")}
      >
        <p>{t("confirm.late")}</p>
      </ConfirmDialog>

      <ConfirmDialog
        open={pending?.kind === "backOut"}
        title={t("confirm.backOutTitle", { name: confirmIdea?.name ?? "" })}
        confirmLabel={t("party.backOut")}
        busy={busy}
        onClose={close}
        onConfirm={() => confirmIdea && void writeAndToast(ideaPath(confirmIdea.id, true), "DELETE")}
      >
        <p>
          {confirmIdea?.cooks.length === 1 && confirmIngredients.some((item) => item.boughtAt === null)
            ? t("confirm.backOutLast")
            : t("confirm.backOut")}
        </p>
      </ConfirmDialog>

      <ConfirmDialog
        open={pending?.kind === "delete"}
        title={t("confirm.deleteTitle", { name: confirmIdea?.name ?? "" })}
        confirmLabel={t("party.delete")}
        danger
        busy={busy}
        onClose={close}
        onConfirm={() => confirmIdea && void writeAndToast(ideaPath(confirmIdea.id), "DELETE")}
      >
        <p>{t("confirm.delete")}</p>
        {confirmIngredients.length > 0 ? <p>{deleteIngredientsText(confirmIngredients)}</p> : null}
      </ConfirmDialog>

      <PhotoView
        photo={viewed?.photoId ? { src: photoUrl(party.id, viewed.photoId, "full"), name: viewed.name } : null}
        onClosed={() => setViewing(null)}
        error={photoError}
        actions={
          viewed && canChangePhotoAndRecipe(viewer, ideaFacts(viewed)) === null ? (
            <>
              <PhotoButton
                className="hd-btn hd-btn--quiet"
                label={t("photo.change")}
                uploading={uploading === viewed.id}
                disabled={uploading !== null}
                onFile={(file) => {
                  setPhotoError(null);
                  void choosePhoto(viewed.id, file).then(setPhotoError);
                }}
              />
              <button type="button" className="hd-btn hd-btn--quiet" disabled={uploading !== null} onClick={() => open({ kind: "removePhoto", idea: viewed })}>
                {t("photo.remove")}
              </button>
            </>
          ) : null
        }
      />

      <ConfirmDialog
        open={pending?.kind === "removePhoto"}
        title={t("photo.removeTitle", { name: confirmIdea?.name ?? "" })}
        confirmLabel={t("photo.remove")}
        danger
        busy={busy}
        onClose={close}
        onConfirm={() => {
          if (!confirmIdea) return;
          void write(photoPath(confirmIdea.id), "DELETE").then((error) => {
            if (error) {
              setPending(null);
              setPhotoError(error);
            }
          });
        }}
      >
        <p>{t("photo.removeBody")}</p>
      </ConfirmDialog>

      <PhotoRecipeDialog
        open={pending?.kind === "photoRecipe"}
        idea={shown?.kind === "photoRecipe" ? shownIdea : null}
        path={shownIdea ? recipePath(shownIdea.id) : ""}
        currentPhoto={shownIdea?.photoId ? photoUrl(party.id, shownIdea.photoId, "thumb") : null}
        saveRecipe={(recipe) => (shownIdea ? saveRecipe(shownIdea.id, recipe) : Promise.resolve(null))}
        savePhoto={(photo) => (shownIdea ? savePhoto(shownIdea.id, photo) : Promise.resolve(null))}
        onClose={close}
      />
    </Shell>
  );
}

/** "Dishes" and "Shopping (3)": plain links, each with its own address. */
function PartyTabs({ partyId, tab, toBuy }: { partyId: string; tab: PartyTab; toBuy: number }) {
  const base = `/p/${encodeURIComponent(partyId)}`;
  return (
    <nav className="hd-tabs hd-head-end on-ground" aria-label={t("tabs.label")}>
      <Link to={base} className="hd-tab" aria-current={tab === "dishes" ? "page" : undefined}>
        {t("tabs.dishes")}
      </Link>
      <Link to={`${base}/shopping`} className="hd-tab" aria-current={tab === "shopping" ? "page" : undefined}>
        {toBuy > 0 ? t("tabs.shoppingCount", { count: toBuy }) : t("tabs.shopping")}
      </Link>
    </nav>
  );
}
