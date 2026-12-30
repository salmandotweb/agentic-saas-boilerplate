"use client"

import { Badge } from "@acme/ui/components/badge"
import { Brand } from "@acme/ui/components/brand"
import { Button, ButtonArrow } from "@acme/ui/components/button"
import { cn } from "@acme/ui/lib/utils"
import { MoonIcon, SunIcon } from "lucide-react"

import { AuthAccessGallery } from "./auth-access-gallery"
import type { Theme } from "./contrast"
import { GALLERY_GROUPS, GALLERY_SECTIONS } from "./gallery"
import { AiSection } from "./sections/ai"
import { ChatSection } from "./sections/chat"
import { BillingSection } from "./sections/billing"
import {
  BadgesSection,
  ButtonsSection,
  CardsSection,
  FormsSection,
  TableSection,
  TabsSection,
} from "./sections/controls"
import { HeadersSection, RolesSection } from "./sections/domain"
import { LegalSection } from "./sections/legal"
import {
  BrandSection,
  ColourSection,
  ContrastSection,
  GeometrySection,
  SurfacesSection,
  TypeSection,
} from "./sections/foundations"
import {
  AccountSection,
  AuditLogSection,
  AuthSection,
  DashboardSection,
  MembersSection,
  ProjectsSection,
  SettingsSection,
  ShellSection,
} from "./sections/screens"
import { EmptySection, ErrorsSection, LoadingSection } from "./sections/states"
import {
  CommandSection,
  DisclosureSection,
  FeedbackSection,
  NavigationSection,
  OverlaysSection,
} from "./sections/structure"
import { useGalleryTheme } from "./use-gallery-theme"

const THEME_CHOICES: readonly {
  theme: Theme
  label: string
  icon: typeof SunIcon
}[] = [
  { theme: "light", label: "Light", icon: SunIcon },
  { theme: "dark", label: "Dark", icon: MoonIcon },
]

/**
 * Light or dark for the gallery alone. It never writes the saved theme, so
 * reviewing the dark palette leaves the product as the reviewer set it.
 */
function GalleryThemeSwitch({
  theme,
  onChange,
}: {
  theme: Theme | null
  onChange: (theme: Theme) => void
}) {
  return (
    <div
      role="group"
      aria-label="Gallery theme (does not change your saved theme)"
      className="flex items-center rounded-lg border border-border p-0.5"
    >
      {THEME_CHOICES.map(({ theme: choice, label, icon: Icon }) => (
        <Button
          key={choice}
          variant="ghost"
          size="xs"
          aria-pressed={theme === choice}
          className={cn(theme === choice && "bg-muted text-foreground")}
          onClick={() => onChange(choice)}
        >
          <Icon aria-hidden data-icon="inline-start" />
          {label}
        </Button>
      ))}
    </div>
  )
}

/**
 * The design-system gallery: every `packages/ui` component, every token in
 * `globals.css`, and every empty, loading and error pattern the app's
 * screens use, from the product's own components fed with fixtures. The
 * drift detector for the screen inventory: a screen whose tokens or patterns
 * are not here is not done.
 */
export function Showcase() {
  const [theme, setTheme] = useGalleryTheme()

  return (
    <div className="min-h-svh bg-background text-foreground">
      <a
        href="#gallery"
        className="sr-only z-50 rounded-lg bg-background p-3 text-primary focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
      >
        Skip to the gallery
      </a>
      <header className="sticky top-0 z-40 border-b border-border bg-background/95 backdrop-blur-sm">
        <div className="mx-auto flex h-14 max-w-6xl items-center gap-4 px-4 sm:px-6">
          <Brand size="sm" />
          <span className="hidden type-label text-muted-foreground sm:inline">
            Design system
          </span>
          <div className="ml-auto flex items-center gap-2">
            <Badge variant="mono">Dev only</Badge>
            <GalleryThemeSwitch theme={theme} onChange={setTheme} />
          </div>
        </div>
        <nav
          aria-label="Gallery sections"
          className="mx-auto max-w-6xl overflow-x-auto px-4 pb-2 sm:px-6 lg:overflow-visible"
        >
          <ul className="flex w-max items-center gap-x-4 gap-y-1 lg:w-auto lg:flex-wrap">
            {GALLERY_GROUPS.map((group) => (
              <li key={group} className="flex items-center gap-3">
                <span className="type-label text-muted-foreground">
                  {group}
                </span>
                <ul className="flex items-center gap-3">
                  {GALLERY_SECTIONS.filter(
                    (section) => section.group === group
                  ).map((section) => (
                    <li key={section.id}>
                      <a
                        href={`#${section.id}`}
                        className="rounded-sm text-sm whitespace-nowrap text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        {section.label}
                      </a>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        </nav>
      </header>

      <main id="gallery" className="mx-auto max-w-6xl px-4 pb-24 sm:px-6">
        <div className="-mx-4 border-b border-border bg-dots px-4 py-16 sm:-mx-6 sm:px-6">
          <Badge variant="eyebrow">Design system</Badge>
          <h1 className="mt-5 max-w-3xl type-display">
            Neutral by default,{" "}
            <span className="text-muted-foreground">yours in one colour</span>.
          </h1>
          <p className="mt-5 max-w-xl type-body-lg text-muted-foreground">
            Ink for every action, one brand colour for the loudest one and for
            focus. Aspekta carries titles and copy, Geist Mono carries labels
            and figures, and every corner is 2px. Everything below comes from
            packages/ui and the product&apos;s own components.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Button variant="cta" size="lg" render={<a href="#colour" />}>
              See the tokens
              <ButtonArrow />
            </Button>
            <Button
              variant="cta-outline"
              size="lg"
              render={<a href="#empty" />}
            >
              See the states
            </Button>
          </div>
        </div>

        <BrandSection />
        <ColourSection />
        <ContrastSection theme={theme} />
        <TypeSection />
        <GeometrySection />
        <SurfacesSection />
        <ButtonsSection />
        <BadgesSection />
        <FormsSection />
        <TabsSection />
        <TableSection />
        <CardsSection />
        <OverlaysSection />
        <CommandSection />
        <DisclosureSection />
        <NavigationSection />
        <FeedbackSection theme={theme} />
        <RolesSection />
        <HeadersSection />
        <EmptySection />
        <LoadingSection />
        <ErrorsSection />
        <ShellSection />
        <DashboardSection />
        <ProjectsSection />
        <AiSection />
        <ChatSection />
        <MembersSection />
        <SettingsSection />
        <BillingSection />
        <AuthAccessGallery />
        <AuditLogSection />
        <AccountSection />
        <AuthSection />
        <LegalSection />
      </main>
    </div>
  )
}
