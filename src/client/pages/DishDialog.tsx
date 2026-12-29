import { useState, type ReactNode } from "react";
import type { Idea } from "../../shared/api";
import { t } from "../i18n";
import { dishIngredients, withMarks } from "../lib/shopping";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { Dialog } from "../components/Dialog";
import { RecipeBody } from "./Recipe";
import { Ingredients, type ShoppingProps } from "./ShoppingList";

/** The part of the window that a shortcut in the row leads to. */
export type DishPart = "ingredients" | "recipe";

interface DishDialogProps {
  open: boolean;
  /** The dish as it is now; kept while the window closes. */
  idea: Idea | null;
  /** Where to start reading; the top without it. */
  part: DishPart | null;
  shopping: ShoppingProps;
  recipePath: string;
  /** Goes up with every saved recipe, because the window stays open meanwhile. */
  recipeVersion: number;
  /** A pasted list was put in the recipe. */
  onRecipeSaved: () => void;
  /** Name tags with the buttons to take the dish or back out. */
  who: ReactNode;
  showIngredients: boolean;
  /** "Add photo or recipe", for the people who may change both. */
  recipeActions: ReactNode;
  /** Save to my recipes, edit, delete. */
  actions: ReactNode;
  onClose: () => void;
}

/** Everything about one dish in one window: who makes it, ingredients, recipe and changes. */
export function DishDialog({ open, idea, part, shopping, recipePath, recipeVersion, onRecipeSaved, who, showIngredients, recipeActions, actions, onClose }: DishDialogProps) {
  // A pasted list that is not added yet, read or not: closing asks first.
  const [dirty, setDirty] = useState(false);
  const [asking, setAsking] = useState(false);

  function requestClose() {
    if (dirty) setAsking(true);
    else onClose();
  }

  const { view, marks, now } = shopping;
  const { items, have } = dishIngredients(withMarks(view.shopping, marks, view.me, now), idea?.id ?? "");
  const start = (name: DishPart) => (part === name ? { tabIndex: -1, "data-autofocus": true } : {});
  const suggested = idea ? (idea.suggestedBy.id === view.me.id ? t("party.suggestedByYou") : t("party.suggestedBy", { name: idea.suggestedBy.name })) : "";

  return (
    <>
      <Dialog open={open} onClose={requestClose} guarded={dirty} title={idea?.name ?? ""} wide>
        {idea ? (
          <div className="hd-dish-window">
            <p className="hd-dish-about">{[`${t(`course.${idea.course}`)}.`, idea.note, suggested].filter(Boolean).join(" ")}</p>
            <section className="hd-dish-who">
              <h3 className="hd-subheading">{t("party.cooks")}</h3>
              <div className="hd-dish-who-row">{who}</div>
            </section>
            {showIngredients ? (
              <section className="hd-dish-ingredients">
                <div className="hd-course-head">
                  <h3 className="hd-subheading" {...start("ingredients")}>
                    {t("recipes.ingredients")}
                  </h3>
                  {items.length > 0 ? <span className="hd-dish-count">{t("ingredients.ready", { have, total: items.length })}</span> : null}
                </div>
                <Ingredients idea={idea} onDirty={setDirty} onRecipeSaved={onRecipeSaved} {...shopping} />
              </section>
            ) : null}
            <section className="hd-dish-recipe">
              <h3 className="hd-subheading" {...start("recipe")}>
                {t("recipe.button")}
              </h3>
              {idea.hasRecipe ? <RecipeBody path={recipePath} version={recipeVersion} /> : <p className="hd-dish-note">{t("recipe.none")}</p>}
              {recipeActions}
            </section>
            {/* Not while a pasted list still waits: that has its own buttons. */}
            {actions && !dirty ? <div className="hd-dish-changes">{actions}</div> : null}
          </div>
        ) : null}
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
