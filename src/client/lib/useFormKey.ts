import { useState } from "react";

/**
 * The key for a form that starts from saved values. New values give a fresh form,
 * but not while someone is typing in it: a page can be refreshed at any moment.
 */
export function useFormKey(saved: string) {
  const [form, setForm] = useState({ key: saved, typing: false });
  if (!form.typing && form.key !== saved) setForm({ key: saved, typing: false });
  return {
    key: form.key,
    onInput: () => setForm((now) => (now.typing ? now : { ...now, typing: true })),
    onSaved: () => setForm((now) => ({ ...now, typing: false })),
  };
}
