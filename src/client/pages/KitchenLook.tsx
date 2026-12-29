import { useState } from "react";
import { KITCHEN_THEMES, type KitchenTheme } from "../../shared/rules";
import { ThemeTiles } from "../components/ThemeTiles";
import { useToast } from "../components/Toast";
import { t } from "../i18n";
import { api } from "../lib/api";
import { errorMessage } from "../lib/errors";
import { pickKitchenTheme } from "../lib/visitor";
import everyday from "../themes/everyday/thumb-kitchen.webp";
import classic from "../themes/classic/thumb.webp";
import rustic from "../themes/rustic/thumb.webp";
import lola from "../themes/lola/thumb.webp";
import bistro from "../themes/bistro/thumb.webp";
import recipebox from "../themes/recipebox/thumb.webp";

const PICTURES: Record<KitchenTheme, string> = { everyday, classic, rustic, lola, bistro, recipebox };

interface KitchenLookProps {
  personId: string;
  saved: KitchenTheme;
  onSaved: (theme: KitchenTheme) => void;
}

/** The look of my kitchen pages. Only the button saves, so trying the pictures costs nothing. */
export function KitchenLook({ personId, saved, onSaved }: KitchenLookProps) {
  const toast = useToast();
  const [choice, setChoice] = useState(saved);
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    try {
      const { theme } = await api<{ theme: KitchenTheme }>("/api/me/kitchen-theme", { method: "PUT", body: { theme: choice } });
      pickKitchenTheme(personId, theme);
      onSaved(theme);
      toast(t("account.kitchenSaved", { name: t(`theme.${theme}`) }));
    } catch (error) {
      toast(errorMessage(error), "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="hd-account hd-kitchen-look">
      <ThemeTiles legend={t("account.kitchenLook")} themes={KITCHEN_THEMES} pictures={PICTURES} value={choice} onChange={setChoice} />
      <p className="hd-account-hint">{t("account.kitchenHint")}</p>
      <button type="button" className="hd-btn hd-btn--primary" disabled={busy || choice === saved} onClick={() => void save()}>
        {t("account.kitchenSave")}
      </button>
    </section>
  );
}
