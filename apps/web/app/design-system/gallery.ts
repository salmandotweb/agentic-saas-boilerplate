/**
 * The gallery's table of contents, and where each `packages/ui` component is
 * shown. `/design-system` is the drift detector (scope 10): `gallery.test.ts`
 * fails when a file in `packages/ui/src/components` is missing here, and
 * `showcase.test.tsx` fails when a component listed here does not render in
 * its section.
 */

export const GALLERY_GROUPS = [
  "Foundations",
  "Controls",
  "Structure",
  "Domain",
  "States",
  "Screens",
] as const

export type GalleryGroup = (typeof GALLERY_GROUPS)[number]

export const GALLERY_SECTIONS = [
  { id: "brand", label: "Brand", group: "Foundations" },
  { id: "colour", label: "Colour", group: "Foundations" },
  { id: "contrast", label: "Contrast", group: "Foundations" },
  { id: "type", label: "Type", group: "Foundations" },
  { id: "geometry", label: "Geometry", group: "Foundations" },
  { id: "surfaces", label: "Surfaces", group: "Foundations" },
  { id: "buttons", label: "Buttons", group: "Controls" },
  { id: "badges", label: "Badges", group: "Controls" },
  { id: "forms", label: "Forms", group: "Controls" },
  { id: "tabs", label: "Tabs", group: "Controls" },
  { id: "table", label: "Table", group: "Controls" },
  { id: "cards", label: "Cards and stats", group: "Controls" },
  { id: "overlays", label: "Overlays", group: "Structure" },
  { id: "command", label: "Command palette", group: "Structure" },
  { id: "disclosure", label: "Disclosure", group: "Structure" },
  { id: "navigation", label: "Navigation", group: "Structure" },
  { id: "feedback", label: "Feedback", group: "Structure" },
  { id: "roles", label: "Roles and states", group: "Domain" },
  { id: "headers", label: "Headers", group: "Domain" },
  { id: "empty", label: "Empty states", group: "States" },
  { id: "loading", label: "Loading", group: "States" },
  { id: "errors", label: "Errors and refusals", group: "States" },
  { id: "shell", label: "Shell", group: "Screens" },
  { id: "dashboard", label: "Dashboard", group: "Screens" },
  { id: "projects", label: "Projects", group: "Screens" },
  { id: "ai", label: "AI", group: "Screens" },
  { id: "chat", label: "Chat", group: "Screens" },
  { id: "members", label: "Members", group: "Screens" },
  { id: "settings", label: "Settings", group: "Screens" },
  { id: "billing", label: "Billing", group: "Screens" },
  { id: "auth-access", label: "Account access", group: "Screens" },
  { id: "audit-log", label: "Audit log", group: "Screens" },
  { id: "account", label: "Account", group: "Screens" },
  { id: "auth", label: "Auth pages", group: "Screens" },
  { id: "legal", label: "Legal pages", group: "Screens" },
] as const satisfies readonly {
  id: string
  label: string
  group: GalleryGroup
}[]

export type GallerySectionId = (typeof GALLERY_SECTIONS)[number]["id"]

export type GalleryComponent = {
  /** The section that shows it. */
  section: GallerySectionId
  /**
   * It takes keyboard focus itself, so it must draw its own visible focus
   * (`gallery.test.ts`), unless it only renders `Button`s that do.
   */
  interactive: boolean
  /**
   * What marks it in the rendered section, when not a `data-slot` that
   * starts with its file name — an overlay shows only its trigger until
   * opened, which carries its own `-trigger` slot.
   */
  probe?: string
}

/** Every file in `packages/ui/src/components`, by name, and where it shows. */
export const GALLERY_COMPONENTS: Readonly<Record<string, GalleryComponent>> = {
  accordion: { section: "disclosure", interactive: true },
  avatar: { section: "feedback", interactive: false },
  badge: { section: "badges", interactive: false },
  brand: { section: "brand", interactive: false },
  breadcrumb: { section: "navigation", interactive: true },
  button: { section: "buttons", interactive: true },
  card: { section: "cards", interactive: false },
  checkbox: { section: "forms", interactive: true },
  command: { section: "command", interactive: true },
  dialog: { section: "overlays", interactive: true },
  "dropdown-menu": { section: "overlays", interactive: true },
  "empty-state": { section: "empty", interactive: false },
  input: { section: "forms", interactive: true },
  label: { section: "forms", interactive: false },
  "metric-card": { section: "cards", interactive: false },
  "page-header": { section: "headers", interactive: false },
  "password-input": { section: "forms", interactive: true },
  popover: { section: "overlays", interactive: false },
  progress: { section: "feedback", interactive: false },
  "radio-group": { section: "forms", interactive: true },
  "scroll-area": { section: "disclosure", interactive: true },
  "section-label": { section: "headers", interactive: false },
  select: { section: "forms", interactive: true },
  separator: { section: "disclosure", interactive: false },
  sheet: { section: "overlays", interactive: true },
  sidebar: { section: "navigation", interactive: true },
  skeleton: { section: "loading", interactive: false },
  sonner: {
    section: "feedback",
    interactive: false,
    // The Toaster's own region, which sonner labels from containerAriaLabel.
    probe: 'section[aria-label^="Gallery notifications"]',
  },
  stat: { section: "cards", interactive: false },
  switch: { section: "forms", interactive: true },
  table: { section: "table", interactive: false },
  tabs: { section: "tabs", interactive: true },
  textarea: { section: "forms", interactive: true },
  tooltip: { section: "overlays", interactive: false },
}

/** The selector that finds a component inside its section. */
export function galleryProbe(name: string): string {
  return GALLERY_COMPONENTS[name]?.probe ?? `[data-slot^="${name}"]`
}
