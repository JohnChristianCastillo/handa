/** Puts the cursor in the first field with an error, which also scrolls to it: in a long form it can be off the screen. */
export function focusFirstError(form: Element) {
  requestAnimationFrame(() => form.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
}
