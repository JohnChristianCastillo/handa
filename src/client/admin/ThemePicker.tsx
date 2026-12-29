import { useId } from "react";
import { THEMES, type Theme } from "../../shared/rules";
import { t } from "../i18n";
import everyday from "../themes/everyday/thumb.webp";
import stilllife from "../themes/stilllife/thumb.webp";
import laidtable from "../themes/laidtable/thumb.webp";
import traditional from "../themes/traditional/thumb.webp";
import fiesta from "../themes/fiesta/thumb.webp";
import christmas from "../themes/christmas/thumb.webp";
import newyear from "../themes/newyear/thumb.webp";
import balloons from "../themes/balloons/thumb.webp";
import cake from "../themes/cake/thumb.webp";
import flowers from "../themes/flowers/thumb.webp";

const PICTURES: Record<Theme, string> = { everyday, stilllife, laidtable, traditional, fiesta, christmas, newyear, balloons, cake, flowers };

interface ThemePickerProps {
  value: Theme;
  onChange: (theme: Theme) => void;
}

/** The look of a party: a picture and a name for each theme. Radio buttons, so the arrow keys work. */
export function ThemePicker({ value, onChange }: ThemePickerProps) {
  const name = useId();
  return (
    <fieldset className="hd-themes">
      <legend className="hd-subheading">{t("partyForm.theme")}</legend>
      <div className="hd-theme-tiles">
        {THEMES.map((theme) => (
          <label className="hd-theme-tile" key={theme}>
            <input type="radio" name={name} value={theme} checked={theme === value} onChange={() => onChange(theme)} />
            <img src={PICTURES[theme]} alt="" width={400} height={300} loading="lazy" decoding="async" />
            <span>{t(`theme.${theme}`)}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
