import { scaleAmount, type Scale } from "../../shared/amounts";
import type { RecipeIngredient } from "../../shared/api";

/** Ingredients to cook with: the scaled amount in its own column, the name beside it. */
export function IngredientList({ ingredients, scale }: { ingredients: readonly RecipeIngredient[]; scale: Scale }) {
  const hasAmounts = ingredients.some((ingredient) => ingredient.amount);
  return (
    <ul className={hasAmounts ? "hd-recipe-ingredients" : "hd-recipe-ingredients hd-recipe-ingredients--names"}>
      {ingredients.map(({ id, name, amount }) => (
        <li key={id}>
          {hasAmounts ? <strong>{amount ? scaleAmount(amount, scale) : ""}</strong> : null}
          <span>{name}</span>
        </li>
      ))}
    </ul>
  );
}
