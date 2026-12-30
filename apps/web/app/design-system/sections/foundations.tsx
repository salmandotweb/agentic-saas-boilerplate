"use client"

import { Badge } from "@acme/ui/components/badge"
import { Brand, AcmeMark } from "@acme/ui/components/brand"
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@acme/ui/components/card"
import { ScrollArea } from "@acme/ui/components/scroll-area"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@acme/ui/components/table"
import { formatDecimal } from "@acme/ui/lib/format"
import { cn } from "@acme/ui/lib/utils"
import { CircleCheckIcon, CircleXIcon } from "lucide-react"
import { type CSSProperties, useMemo, useSyncExternalStore } from "react"

import {
  AA_MINIMUM,
  CONTRAST_PAIRS,
  type ContrastPair,
  pairLabel,
  pairRatio,
  parseHex,
  type Rgb,
  type Theme,
  UNPAIRED_TOKENS,
} from "../contrast"
import {
  GalleryRow,
  GallerySection,
  Specimen,
  SpecimenGrid,
} from "../gallery-kit"
import {
  BRAND_INPUTS,
  BRAND_ROLES,
  SURFACE_UTILITIES,
  THEME_COLORS,
  THEME_VALUES,
  TOKEN_GROUPS,
  type TokenSwatch,
  TYPE_SCALE,
} from "../tokens"

/** The swatch of each token that is the brand, as the Colour section shows it. */
const BRAND_ROLE_SWATCHES: readonly TokenSwatch[] = TOKEN_GROUPS.flatMap(
  (group) => group.tokens as readonly TokenSwatch[]
).filter((swatch) => BRAND_ROLES[swatch.token] === "brand")

export function BrandSection() {
  return (
    <GallerySection
      id="brand"
      title="The mark and the brand colour"
      description="The mark is drawn in currentColor, ink from the lockup, so it inverts on a dark surface and never spends the brand. The brand colour is set once per project by pnpm init:project, and reaches a screen only through the four roles below."
    >
      <GalleryRow label="Lockups">
        <Brand />
        <Brand variant="wordmark" />
        <Brand variant="mark" />
      </GalleryRow>
      <GalleryRow label="Sizes">
        <Brand size="sm" />
        <Brand />
        <Brand size="lg" />
      </GalleryRow>
      <GalleryRow label="Mark alone">
        <AcmeMark aria-label="Acme" className="size-10 text-primary" />
        <span className="flex items-center gap-2 rounded-lg bg-foreground p-3 text-background">
          <AcmeMark className="size-6" />
          <span className="type-label">On ink</span>
        </span>
      </GalleryRow>
      <GalleryRow label="Brand colour">
        <BrandSwatches />
      </GalleryRow>
      <GalleryRow label="Where it goes">
        <div className="grid w-full grid-cols-2 gap-4 sm:grid-cols-4">
          {BRAND_ROLE_SWATCHES.map((swatch) => (
            <Swatch key={swatch.token} swatch={swatch} />
          ))}
        </div>
        <p className="max-w-2xl text-xs text-muted-foreground">
          Highlight is the single loudest action on a screen, once; the ring is
          every focus; chart-1 is the series a chart is about. Everything else —
          buttons, links, tabs, the rail — is ink.
        </p>
      </GalleryRow>
    </GallerySection>
  )
}

/**
 * The brand's two inputs, drawn from their variables: there is no
 * `bg-brand` to name, so a screen never paints the brand but through a role.
 */
function BrandSwatches() {
  return (
    <div className="flex flex-wrap items-end gap-4">
      <span
        style={{
          backgroundColor: "var(--brand)",
          color: "var(--brand-foreground)",
        }}
        className="flex h-16 w-40 items-end rounded-md border border-border p-2 text-sm font-medium"
      >
        Aa
      </span>
      <div className="flex flex-col gap-0.5">
        {BRAND_INPUTS.map(({ token, role }) => (
          <span key={token} className="text-xs text-muted-foreground">
            <span className="font-mono text-2xs text-foreground">
              --{token}
            </span>{" "}
            · {role}
          </span>
        ))}
      </div>
    </div>
  )
}

function Swatch({ swatch }: { swatch: TokenSwatch }) {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div
        className={cn(
          "flex h-16 items-end rounded-md border border-border p-2",
          swatch.className
        )}
      >
        {swatch.foreground ? (
          <span
            className={cn("text-sm font-medium", swatch.foreground.className)}
          >
            Aa
          </span>
        ) : null}
      </div>
      <div className="flex flex-col gap-0.5">
        <span className="font-mono text-2xs break-all text-foreground">
          --{swatch.token}
        </span>
        {swatch.foreground ? (
          <span className="font-mono text-2xs break-all text-muted-foreground">
            --{swatch.foreground.token}
          </span>
        ) : null}
        <span className="text-xs text-muted-foreground">{swatch.role}</span>
      </div>
    </div>
  )
}

export function ColourSection() {
  return (
    <GallerySection
      id="colour"
      title="Every colour, and nothing else"
      description="A neutral scale and one brand colour. Each token is a CSS variable in packages/ui/src/styles/globals.css, redefined under .dark rather than inverted. Screens name the semantic class — bg-primary, text-destructive — never a value."
    >
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-1">
          <h3 className="type-h4">Brand</h3>
          <p className="max-w-2xl type-body text-muted-foreground">
            The two values pnpm init:project writes into each theme. Inputs, not
            utilities: there is no bg-brand, so the brand reaches a screen only
            as highlight, ring, sidebar-ring and chart-1.
          </p>
        </div>
        <BrandSwatches />
      </div>
      {TOKEN_GROUPS.map((group) => (
        <div key={group.id} className="flex flex-col gap-4">
          <div className="flex flex-col gap-1">
            <h3 className="type-h4">{group.title}</h3>
            <p className="max-w-2xl type-body text-muted-foreground">
              {group.description}
            </p>
          </div>
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
            {group.tokens.map((swatch) => (
              <Swatch key={swatch.token} swatch={swatch} />
            ))}
          </div>
        </div>
      ))}
    </GallerySection>
  )
}

function subscribeToTheme(onChange: () => void): () => void {
  const observer = new MutationObserver(onChange)
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["class"],
  })
  return () => observer.disconnect()
}

/**
 * Every colour's value in the theme on screen, as one string: the brand's
 * inputs too, and each token that is `var(--brand)` resolved, as the
 * browser computes a custom property.
 */
function readTokenValues(): string {
  const style = getComputedStyle(document.documentElement)
  return THEME_COLORS.map((token) =>
    style.getPropertyValue(`--${token}`).trim()
  ).join(" ")
}

/**
 * A pair drawn with the variables themselves: a class per pair would be a
 * second hand-kept list that could disagree with the pair it illustrates.
 */
function pairSample(pair: ContrastPair, theme: Theme) {
  const surface: CSSProperties = { backgroundColor: `var(--${pair.bg})` }
  const tint: CSSProperties = pair.tint
    ? {
        backgroundColor: `color-mix(in oklab, var(--${pair.tint.token}) ${
          pair.tint.alpha[theme] * 100
        }%, transparent)`,
      }
    : {}
  const ink =
    pair.fgAlpha === undefined
      ? `var(--${pair.fg})`
      : `color-mix(in oklab, var(--${pair.fg}) ${pair.fgAlpha * 100}%, transparent)`
  return (
    <span
      aria-hidden
      style={surface}
      className="inline-flex rounded-sm border border-border p-1"
    >
      <span
        style={tint}
        className="inline-flex h-6 min-w-10 items-center justify-center rounded-sm px-1.5"
      >
        {pair.kind === "text" ? (
          <span style={{ color: ink }} className="text-sm font-medium">
            Aa
          </span>
        ) : (
          <span
            style={{ backgroundColor: ink }}
            className="size-2.5 rounded-full"
          />
        )}
      </span>
    </span>
  )
}

export function ContrastSection({ theme }: { theme: Theme | null }) {
  const serialized = useSyncExternalStore(
    subscribeToTheme,
    readTokenValues,
    () => ""
  )
  const tokens = useMemo(() => {
    const values = serialized.split(" ")
    const read: Record<string, Rgb> = {}
    THEME_COLORS.forEach((token, index) => {
      const rgb = parseHex(values[index] ?? "")
      if (rgb) read[token] = rgb
    })
    return read
  }, [serialized])
  const shown: Theme = theme ?? "light"

  return (
    <GallerySection
      id="contrast"
      title="Every pair passes AA"
      description={
        <>
          The pairs the system draws, measured in the theme on screen: text
          4.5:1, a focus ring 3:1 (WCAG 2.2 AA). A tinted chip is its colour at
          a few percent over the surface under it, and a hovered button a deeper
          tint. contrast.test.ts checks the same list against both themes in
          globals.css — the brand init:project wrote included — so a token that
          breaks one fails CI.
        </>
      }
    >
      <div className="rounded-lg border border-border">
        <ScrollArea className="h-[28rem]">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-4">Sample</TableHead>
                <TableHead>Pair</TableHead>
                <TableHead>Where</TableHead>
                <TableHead className="text-right">Needs</TableHead>
                <TableHead className="pr-4 text-right">
                  {shown === "dark" ? "Dark" : "Light"}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {CONTRAST_PAIRS.map((pair) => {
                const ratio = pairRatio(pair, tokens, shown)
                const minimum = AA_MINIMUM[pair.kind]
                const label = pairLabel(pair, shown)
                return (
                  <TableRow key={pairLabel(pair)}>
                    <TableCell className="pl-4">
                      {pairSample(pair, shown)}
                    </TableCell>
                    <TableCell className="font-mono text-xs">{label}</TableCell>
                    <TableCell wrap className="text-xs text-muted-foreground">
                      {pair.where}
                    </TableCell>
                    <TableCell data-numeric className="text-right text-xs">
                      {minimum}:1
                    </TableCell>
                    <TableCell data-numeric className="pr-4 text-right">
                      {ratio === null ? (
                        <span className="text-muted-foreground">—</span>
                      ) : ratio >= minimum ? (
                        <Badge variant="success">
                          <CircleCheckIcon
                            aria-hidden
                            data-icon="inline-start"
                          />
                          {formatDecimal(ratio)}
                        </Badge>
                      ) : (
                        <Badge variant="destructive">
                          <CircleXIcon aria-hidden data-icon="inline-start" />
                          {formatDecimal(ratio)}
                        </Badge>
                      )}
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </ScrollArea>
      </div>
      <GalleryRow label="Not paired" className="flex-col items-start gap-1">
        {Object.entries(UNPAIRED_TOKENS).map(([token, why]) => (
          <p key={token} className="text-xs text-muted-foreground">
            <span className="font-mono text-foreground">--{token}</span> · {why}
          </p>
        ))}
      </GalleryRow>
    </GallerySection>
  )
}

export function TypeSection() {
  return (
    <GallerySection
      id="type"
      title="Aspekta and Geist Mono"
      description="Each type-* utility sets family, size, leading, tracking and weight together. Headings sit at 500: the scale carries the emphasis. Labels are always mono, uppercase and tracked."
    >
      <div className="flex flex-col divide-y divide-border">
        {TYPE_SCALE.map(({ utility, spec, sample }) => (
          <div
            key={utility}
            className="grid items-baseline gap-2 py-4 md:grid-cols-[9rem_12rem_1fr]"
          >
            <span className="font-mono text-2xs text-foreground">
              {utility}
            </span>
            <span className="font-mono text-2xs text-muted-foreground">
              {spec}
            </span>
            <span className={cn(utility, "min-w-0 break-words")}>{sample}</span>
          </div>
        ))}
      </div>
      <GalleryRow label="Faces">
        {THEME_VALUES.fonts.map(({ token, className, role }) => (
          <Specimen key={token} title={`--${token}`} note={role}>
            <span className={cn(className, "text-lg")}>Invite sent to Sam</span>
          </Specimen>
        ))}
      </GalleryRow>
      <GalleryRow label="Label and tracking">
        {THEME_VALUES.text.map(({ token, className, role }) => (
          <Specimen key={token} title={`--${token}`} note={role}>
            <span
              className={cn(
                className,
                token.startsWith("tracking-display")
                  ? "text-2xl"
                  : "font-mono uppercase"
              )}
            >
              {token.startsWith("tracking-display")
                ? "Ship it"
                : "Active projects"}
            </span>
          </Specimen>
        ))}
      </GalleryRow>
      <GalleryRow label="data-numeric">
        <Specimen title="Tabular" note="Figures that change in place">
          <span data-numeric className="flex flex-col text-lg">
            <span>1,111.11</span>
            <span>8,888.88</span>
          </span>
        </Specimen>
        <Specimen title="Proportional" note="Without it, digits reflow">
          <span className="flex flex-col text-lg">
            <span>1,111.11</span>
            <span>8,888.88</span>
          </span>
        </Specimen>
      </GalleryRow>
    </GallerySection>
  )
}

export function GeometrySection() {
  return (
    <GallerySection
      id="geometry"
      title="Two-pixel corners, one line, little shadow"
      description="--radius is 0.125rem and every rounded-* step derives from it, so rounded-lg reads as square and only rounded-full is a pill. A card is a 1px line with no shadow; only what floats over the page casts one."
    >
      <GalleryRow label="Radius">
        {THEME_VALUES.radius.map(({ token, className, role }) => (
          <div key={token} className="flex flex-col items-start gap-2">
            <span
              className={cn(
                "size-14 border border-primary bg-accent",
                className
              )}
            />
            <span className="font-mono text-2xs text-foreground">
              --{token}
            </span>
            <span className="text-xs text-muted-foreground">{role}</span>
          </div>
        ))}
        <div className="flex flex-col items-start gap-2">
          <span className="size-14 rounded-full border border-primary bg-accent" />
          <span className="font-mono text-2xs text-foreground">
            rounded-full
          </span>
          <span className="text-xs text-muted-foreground">
            Pills, dots, avatars
          </span>
        </div>
      </GalleryRow>
      <GalleryRow label="Card density">
        <SpecimenGrid>
          <Card>
            <CardHeader>
              <CardTitle>--card-spacing 16px</CardTitle>
            </CardHeader>
            <CardContent className="type-body text-muted-foreground">
              The default card: settings sections, project cards.
            </CardContent>
          </Card>
          <Card size="sm">
            <CardHeader>
              <CardTitle>--card-spacing 12px</CardTitle>
            </CardHeader>
            <CardContent className="type-body text-muted-foreground">
              size=&quot;sm&quot;: dense tiles and side panels.
            </CardContent>
          </Card>
        </SpecimenGrid>
      </GalleryRow>
      <GalleryRow label="Elevation">
        {[
          ["Card", "A 1px line, no shadow", "border border-border bg-card"],
          [
            "Pill tab",
            "shadow-xs",
            "border border-border bg-background shadow-xs",
          ],
          [
            "Menu, popover",
            "shadow-md and a ring",
            "bg-popover shadow-md ring-1 ring-border",
          ],
          ["Sheet", "shadow-lg", "bg-popover shadow-lg"],
        ].map(([title, note, className]) => (
          <div key={title} className="flex flex-col gap-2">
            <span
              className={cn(
                "flex h-16 w-32 items-end rounded-lg p-2 text-xs",
                className
              )}
            >
              {title}
            </span>
            <span className="text-xs text-muted-foreground">{note}</span>
          </div>
        ))}
      </GalleryRow>
    </GallerySection>
  )
}

export function SurfacesSection() {
  return (
    <GallerySection
      id="surfaces"
      title="Surfaces"
      description="Textures, not colours: each is drawn from the tokens, so it follows the theme, and the glow and the gradient follow the brand."
    >
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {SURFACE_UTILITIES.map(({ utility, className, role }) => (
          <div key={utility} className="flex flex-col gap-2">
            <div
              className={cn("h-32 rounded-lg border border-border", className)}
            />
            <span className="font-mono text-2xs text-foreground">
              {utility}
            </span>
            <span className="text-xs text-muted-foreground">{role}</span>
          </div>
        ))}
      </div>
      <p className="type-body text-muted-foreground">
        Select this sentence: the selection is the brand at 25%, from
        ::selection in the base layer.
      </p>
    </GallerySection>
  )
}
