import { THEMES, type Theme } from "../../shared/rules";
import { ThemeTiles } from "../components/ThemeTiles";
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

/** The look of a party. */
export function ThemePicker({ value, onChange }: ThemePickerProps) {
  return <ThemeTiles legend={t("partyForm.theme")} themes={THEMES} pictures={PICTURES} value={value} onChange={onChange} />;
}
