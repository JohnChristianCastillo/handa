// The theme variable contract. Every theme defines all of these on
// [data-theme="<id>"], and components style themselves only through them.
// The pictures behind the page are not variables: see ground.css.
export const THEME_VARIABLES = [
  "--hd-ground-color", // solid colour behind the art, also the browser chrome
  "--hd-on-ground", // text placed directly on the ground
  "--hd-on-ground-muted", // secondary text on the ground
  "--hd-on-ground-strong", // the "Still open" sentence
  "--hd-link-on-ground", // links on the ground
  "--hd-tab-line", // line under the current tab
  "--hd-surface", // the paper of cards and dialogs
  "--hd-ink", // text on the paper
  "--hd-ink-muted", // secondary text on the paper
  "--hd-accent", // headings on the paper, the current area, chosen buttons
  "--hd-accent-ink", // text on --hd-accent
  "--hd-line", // thin rules and the line under text buttons
  "--hd-field", // fill of inputs
  "--hd-input-line", // border of inputs, checkboxes and buttons with a border
  "--hd-primary", // main buttons
  "--hd-primary-hover", // --hd-primary when hovered or pressed
  "--hd-primary-ink", // text on --hd-primary
  "--hd-card", // name tag: someone else makes it
  "--hd-card-ink", // text on --hd-card
  "--hd-mine", // name tag: you make it; also a ticked box
  "--hd-mine-ink",
  "--hd-mine-row", // strip across the whole row of a dish you make
  "--hd-open-line", // dashed outline of "Nobody yet"
  "--hd-danger", // errors and destructive actions (text on the paper)
  "--hd-focus", // focus outline
  "--hd-focus-halo", // ring between element and focus outline
  "--hd-font",
  "--hd-font-heading",
  "--hd-heading-weight",
  "--hd-heading-style",
  "--hd-button-radius", // main buttons
  "--hd-tag-radius", // name tags
  "--hd-chosen-radius", // the current area and chosen buttons
  "--hd-paper-image", // edge of the cards, a border-image source ("none" for no cards)
  "--hd-paper-slice",
  "--hd-paper-repeat",
  "--hd-paper-shadow",
] as const;

export type ThemeVariable = (typeof THEME_VARIABLES)[number];

// Shared tokens: sizes and spacing, defined on :root in themes/shared.css.
// A theme may set its own value where its typeface or paper needs it.
export const SHARED_VARIABLES = [
  "--hd-paper-border", // room between the edge of a card and its text
  "--hd-paper-width", // how wide the drawn edge is
  "--hd-paper-inset", // the plain fill stops this far from the edge, in total
  "--hd-mine-out", // how far the green strip reaches into the edge
  "--hd-lift", // how far the ground reaches above the first card
  "--hd-head-gap", // between the tabs and the first card, room for the header art
  "--hd-head-measure", // the title keeps clear of the header art
  "--hd-title-space", // above a page title
  "--hd-dish-room", // a dish keeps this much beside the name tags; otherwise they go below
  "--hd-column-gap",
  "--hd-list-max", // widest single column of cards
  "--hd-theme-tile", // a picture in the theme picker, at least
  "--hd-control-radius",
  "--hd-check-radius",
  "--hd-field-line", // line under an input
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
  "--hd-window-max", // the dish window, two columns on wide screens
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
