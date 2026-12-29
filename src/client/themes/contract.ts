// The theme variable contract. Every theme defines all of these on
// [data-theme="<id>"], and components style themselves only through them.
export const THEME_VARIABLES = [
  "--hd-ground", // page background (may be a gradient)
  "--hd-ground-color", // solid colour behind --hd-ground, also the browser chrome
  "--hd-on-ground", // text placed directly on the ground
  "--hd-on-ground-muted", // secondary text on the ground
  "--hd-on-ground-shadow", // shadow for text on the ground ("none" when not needed)
  "--hd-link-on-ground", // links on the ground
  "--hd-surface", // trays, dialogs, inputs, buttons on the ground
  "--hd-ink", // text on surfaces
  "--hd-ink-muted", // secondary text on surfaces
  "--hd-rim", // tray rim
  "--hd-line", // rule between dishes in a tray
  "--hd-input-line", // border of inputs, checkboxes and quiet buttons
  "--hd-primary", // main buttons
  "--hd-primary-hover", // --hd-primary when hovered or pressed
  "--hd-primary-ink", // text on --hd-primary and --hd-danger
  "--hd-card", // place card: someone else makes it
  "--hd-card-fold", // its back half, seen over the fold
  "--hd-card-ink", // text on --hd-card
  "--hd-mine", // place card: you make it
  "--hd-mine-fold",
  "--hd-mine-ink",
  "--hd-mine-row", // band across the whole row of a dish you make
  "--hd-open-line", // dashed outline of "Nobody yet"
  "--hd-danger", // errors and destructive actions (text on surfaces and button fill)
  "--hd-focus", // focus outline
  "--hd-focus-halo", // ring between element and focus outline
  "--hd-bottom-space", // empty space below the content (room for bottom decoration)
] as const;

export type ThemeVariable = (typeof THEME_VARIABLES)[number];

// Shared tokens: the same for every theme, defined on :root in themes/shared.css.
// Values that differ on phones are redefined there below 600px.
export const SHARED_VARIABLES = [
  "--hd-font",
  "--hd-size-title",
  "--hd-size-course",
  "--hd-size-dish",
  "--hd-size-lead", // date line and "Still open" sentence
  "--hd-size-wordmark",
  "--hd-size-place", // name on a place card
  "--hd-size-body",
  "--hd-size-button",
  "--hd-size-small",
  "--hd-line-title",
  "--hd-line-heading",
  "--hd-line-body",
  "--hd-tracking-title",
  "--hd-tray-radius",
  "--hd-tray-rim",
  "--hd-tray-pad",
  "--hd-control-radius",
  "--hd-card-radius",
  "--hd-card-fold-width",
  "--hd-card-min",
  "--hd-line-width",
  "--hd-dash-width",
  "--hd-focus-width",
  "--hd-underline-offset",
  "--hd-touch",
  "--hd-check-size", // shopping checkbox, inside a --hd-touch target
  "--hd-tab-underline", // underline of the current party tab
  "--hd-page-max",
  "--hd-page-pad",
  "--hd-dialog-max",
  "--hd-measure", // longest line of a typed recipe
  "--hd-course-gap",
  "--hd-dish-pad",
  "--hd-item-pad", // shopping rows: compact, for use in the shop
  "--hd-group-head-space", // above a dish heading inside a shopping tray
  "--hd-space-1",
  "--hd-space-2",
  "--hd-space-3",
  "--hd-space-4",
  "--hd-space-5",
  "--hd-space-6",
  "--hd-dialog-shadow",
  "--hd-scrim",
  "--hd-plate-size", // dish photo in the row: a small enamel plate
  "--hd-plate-rim", // rim of the plate and of the large photo
  "--hd-plate-gap", // between the plate and the dish name
  "--hd-drop-line", // where a dragged dish will land
  "--hd-icon-size", // Google's "G" on its button
  "--hd-button-border", // the Google button: a secondary button with a border
  "--hd-limit-width", // the recipe limit field on the People page
  "--hd-day-width", // the days in the week
  "--hd-month-day-height", // a day in the month
  "--hd-month-dot", // a meal in the month on phones
  "--hd-title-gap", // between the groups of a day ("Dessert")
  "--hd-line-cook", // ingredients and text on the day page
  "--hd-recipe-photo-height", // the photo on a recipe's own page, at most
  "--hd-photo-max-height", // the large photo, so photo and name stay within 90% of the screen
] as const;

export type SharedVariable = (typeof SHARED_VARIABLES)[number];
