import { Link } from "react-router";
import type { KitchenMeal } from "../../shared/api";
import type { Scale } from "../../shared/amounts";
import { t } from "../i18n";
import { apiPath } from "../lib/api";
import { cookingMeals, isUnsaved, withoutMeal, withScale } from "../lib/kitchen";
import { SCALE_OPTIONS } from "../lib/recipes";
import { Segments } from "../components/Segments";
import { useToast } from "../components/Toast";
import { kitchenError, useKitchen } from "./Kitchen";

/** "Cooking": the ticked recipes, above the list of recipes. Nothing ticked: nothing to show. */
export function Cooking() {
  const { state, change } = useKitchen();
  const toast = useToast();
  const meals = state.status === "ready" ? cookingMeals(state.data) : [];
  if (meals.length === 0) return null;

  async function run(action: () => Promise<unknown>, done?: string) {
    try {
      await action();
      if (done) toast(done);
    } catch (error) {
      toast(kitchenError(error), "error");
    }
  }

  const setScale = ({ id }: KitchenMeal, scale: Scale) =>
    run(() => change(apiPath`/meals/${id}`, "PATCH", { scale }, (view) => withScale(view, id, scale)));
  const finish = ({ id, name }: KitchenMeal) =>
    run(() => change(apiPath`/meals/${id}/done`, "PUT", {}, (view) => withoutMeal(view, id)), t("cooking.finished", { name }));
  const takeOff = ({ id }: KitchenMeal) => run(() => change(apiPath`/meals/${id}`, "DELETE", undefined, (view) => withoutMeal(view, id)));

  return (
    <section className="hd-course hd-cooking" aria-labelledby="cooking">
      <div className="hd-course-head on-ground">
        <h2 className="hd-heading" id="cooking">
          {t("cooking.title")}
        </h2>
      </div>
      <ul className="hd-tray">
        {meals.map((meal) => (
          <li key={meal.recipeId ?? meal.id} className="hd-dish">
            <h3 className="hd-dish-name">{meal.recipeId ? <Link to={`/recipes/${meal.recipeId}`}>{meal.name}</Link> : meal.name}</h3>
            {/* Someone else's recipe that is only for them has no id here, but does have ingredients to scale. */}
            {meal.recipeId || meal.ingredients.length > 0 ? (
              <Segments
                label={t("cooking.scale", { name: meal.name })}
                options={SCALE_OPTIONS}
                value={meal.scale}
                disabled={isUnsaved(meal)}
                onChange={(scale) => void setScale(meal, scale)}
              />
            ) : null}
            <div className="hd-dish-actions">
              <button type="button" className="hd-btn hd-btn--text" disabled={isUnsaved(meal)} onClick={() => void finish(meal)}>
                {t("cooking.done")}
              </button>
              <button type="button" className="hd-btn hd-btn--text" disabled={isUnsaved(meal)} onClick={() => void takeOff(meal)}>
                {t("cooking.takeOff")}
              </button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
