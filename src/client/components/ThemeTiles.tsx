import { useId } from "react";
import type { KitchenTheme, Theme } from "../../shared/rules";
import { t } from "../i18n";

interface ThemeTilesProps<T extends Theme | KitchenTheme> {
  legend: string;
  themes: readonly T[];
  pictures: Record<T, string>;
  value: T;
  onChange: (theme: T) => void;
}

/** A picture and a name for each theme. Radio buttons, so the arrow keys work. */
export function ThemeTiles<T extends Theme | KitchenTheme>({ legend, themes, pictures, value, onChange }: ThemeTilesProps<T>) {
  const name = useId();
  return (
    <fieldset className="hd-themes">
      <legend className="hd-subheading">{legend}</legend>
      <div className="hd-theme-tiles">
        {themes.map((theme) => (
          <label className="hd-theme-tile" key={theme}>
            <input type="radio" name={name} value={theme} checked={theme === value} onChange={() => onChange(theme)} />
            <img src={pictures[theme]} alt="" width={400} height={300} loading="lazy" decoding="async" />
            <span>{t(`theme.${theme}`)}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
