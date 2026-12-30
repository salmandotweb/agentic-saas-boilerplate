"use client"

import {
  MODEL_PROVIDER,
  type ModelProvider,
} from "@acme/shared/constants/enums"
import {
  DEFAULT_MODEL_BINDING,
  MODEL_CHOICES,
  parseModelBinding,
} from "@acme/shared/constants/models"
import { Badge } from "@acme/ui/components/badge"
import { Button, ButtonArrow } from "@acme/ui/components/button"
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@acme/ui/components/card"
import { Checkbox } from "@acme/ui/components/checkbox"
import { Input } from "@acme/ui/components/input"
import { Label } from "@acme/ui/components/label"
import { MetricCard, MetricCardGrid } from "@acme/ui/components/metric-card"
import { PasswordInput } from "@acme/ui/components/password-input"
import { RadioGroup, RadioGroupItem } from "@acme/ui/components/radio-group"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@acme/ui/components/select"
import {
  Stat,
  StatDelta,
  StatFooter,
  StatLabel,
  StatSparkline,
  StatValue,
} from "@acme/ui/components/stat"
import { Switch } from "@acme/ui/components/switch"
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@acme/ui/components/table"
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@acme/ui/components/tabs"
import { Textarea } from "@acme/ui/components/textarea"
import { formatCents, formatPercent } from "@acme/ui/lib/format"
import {
  ArrowDownRightIcon,
  ArrowUpRightIcon,
  CircleCheckIcon,
  CircleXIcon,
  DownloadIcon,
  MoreHorizontalIcon,
  PlusIcon,
  SettingsIcon,
  ShareIcon,
} from "lucide-react"
import { useId, useState } from "react"

import { humanizeState } from "@/components/formatters"
import { GRANTABLE_ROLES } from "@/features/members/components/role-select"
import { ROLE_SUMMARY } from "@/lib/roles"

import {
  GalleryRow,
  GallerySection,
  Specimen,
  SpecimenGrid,
} from "../gallery-kit"
import { TOKEN_GROUPS, type TokenSwatch } from "../tokens"

export function ButtonsSection() {
  return (
    <GallerySection
      id="buttons"
      title="Ink for actions, the brand once"
      description="In the app an action is Aspekta sentence case, in ink. The cta, cta-highlight and cta-outline trio is the marketing and onboarding treatment, with ButtonArrow as its divided segment. The brand fills one button a screen at most."
    >
      <GalleryRow label="Variants">
        <Button>Save changes</Button>
        <Button variant="outline">
          <ShareIcon aria-hidden data-icon="inline-start" />
          Share
        </Button>
        <Button variant="secondary">View invoices</Button>
        <Button variant="ghost">Cancel</Button>
        <Button variant="destructive">Delete project…</Button>
        <Button variant="link">What is a workspace?</Button>
      </GalleryRow>
      <GalleryRow label="Calls to action">
        <Button variant="cta">
          Get started
          <ButtonArrow />
        </Button>
        <Button variant="cta-outline">Read the docs</Button>
        <Button variant="cta" size="lg">
          Create a workspace
          <ButtonArrow />
        </Button>
        <Button variant="cta-outline" size="lg">
          Talk to us
        </Button>
        <Button variant="cta" size="sm">
          Invite
          <ButtonArrow />
        </Button>
      </GalleryRow>
      <GalleryRow label="Brand, once a screen">
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="highlight">
              <PlusIcon aria-hidden data-icon="inline-start" />
              New project
            </Button>
            <Button variant="cta-highlight" size="lg">
              Start free
              <ButtonArrow />
            </Button>
          </div>
          <p className="max-w-xl text-xs text-muted-foreground">
            Shown together only here. In the app highlight is the top bar&apos;s
            New project; cta-highlight is the marketing hero. Two brand-coloured
            actions on one screen means one of them is wrong.
          </p>
        </div>
      </GalleryRow>
      <GalleryRow label="Sizes">
        <Button size="xs">Extra small</Button>
        <Button size="sm">Small</Button>
        <Button>Default</Button>
        <Button size="lg">Large</Button>
        <Button size="xl">Extra large</Button>
      </GalleryRow>
      <GalleryRow label="Icon">
        <Button size="icon-xs" variant="outline" aria-label="More actions">
          <MoreHorizontalIcon aria-hidden />
        </Button>
        <Button size="icon-sm" variant="ghost" aria-label="Settings">
          <SettingsIcon aria-hidden />
        </Button>
        <Button size="icon" variant="outline" aria-label="Share">
          <ShareIcon aria-hidden />
        </Button>
        <Button size="icon-lg" aria-label="New project">
          <PlusIcon aria-hidden />
        </Button>
        <Button>
          <DownloadIcon aria-hidden data-icon="inline-start" />
          Export CSV
        </Button>
      </GalleryRow>
      <GalleryRow label="Disabled">
        <Button disabled>Save changes</Button>
        <Button variant="outline" disabled>
          Outline
        </Button>
        <Button variant="destructive" disabled>
          Delete project…
        </Button>
        <Button variant="cta" disabled>
          Get started
          <ButtonArrow />
        </Button>
      </GalleryRow>
    </GallerySection>
  )
}

export function BadgesSection() {
  return (
    <GallerySection
      id="badges"
      title="Tints and mono chips"
      description="A status badge is a tint of its colour, never a fill. eyebrow heads a section; mono marks metadata — a role, a plan, an archived project."
    >
      <GalleryRow label="Status">
        <Badge variant="success">
          <CircleCheckIcon aria-hidden data-icon="inline-start" />
          Saved
        </Badge>
        <Badge variant="destructive">
          <CircleXIcon aria-hidden data-icon="inline-start" />
          Did not load
        </Badge>
        <Badge variant="warning">3 of 3 seats</Badge>
        <Badge variant="info">Beta</Badge>
        <Badge variant="secondary">Draft</Badge>
      </GalleryRow>
      <GalleryRow label="Base">
        <Badge>Owner</Badge>
        <Badge variant="outline">Member</Badge>
        <Badge variant="ghost">Ghost</Badge>
        <Badge variant="link" render={<a href="#badges" />}>
          Link
        </Badge>
      </GalleryRow>
      <GalleryRow label="Mono">
        <Badge variant="eyebrow">Built for teams</Badge>
        <Badge variant="mono">Archived</Badge>
        <Badge variant="mono">This week</Badge>
        <Badge variant="mono" data-numeric>
          {formatPercent(0.925)}
        </Badge>
      </GalleryRow>
      <GalleryRow label="Brand">
        <Badge variant="highlight">New</Badge>
        <span className="text-xs text-muted-foreground">
          Marketing surfaces only, as that screen&apos;s one highlight.
        </span>
      </GalleryRow>
    </GallerySection>
  )
}

/** How the model picker names each provider's group. */
const PROVIDER_LABEL: Readonly<Record<ModelProvider, string>> = {
  anthropic: "Anthropic",
  openai: "OpenAI",
}

/** The models the web offers, under their provider. */
const MODEL_GROUPS = MODEL_PROVIDER.map(
  (provider) =>
    [
      provider,
      MODEL_CHOICES.filter(
        ({ binding }) => parseModelBinding(binding)?.provider === provider
      ),
    ] as const
).filter(([, models]) => models.length > 0)

/** A colour choice's fills: the chart tokens, the brand's first. */
const CHART_SWATCHES: readonly TokenSwatch[] =
  TOKEN_GROUPS.find((group) => group.id === "charts")?.tokens ?? []

export function FormsSection() {
  const [color, setColor] = useState<string>(CHART_SWATCHES[0]?.token ?? "")
  const [role, setRole] = useState<string>("member")
  const colorLabel = useId()
  const roleLabel = useId()

  return (
    <GallerySection
      id="forms"
      title="Inputs and choices"
      description="Outlines that hold 3:1 on any surface, a 32px control height, and focus drawn in the brand. Every control has a visible label; a refusal sits under its field and is announced."
    >
      <div className="grid gap-8 md:grid-cols-2">
        <div className="flex flex-col gap-5">
          <div className="flex flex-col gap-2">
            <Label htmlFor="gallery-name">Project name</Label>
            <Input id="gallery-name" placeholder="Checkout v2" />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="gallery-description">Description</Label>
            <Textarea
              id="gallery-description"
              placeholder="What this project is for, in a sentence."
            />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="gallery-model">Model</Label>
            <Select
              items={MODEL_CHOICES.map(({ binding, label }) => ({
                value: binding,
                label,
              }))}
              defaultValue={DEFAULT_MODEL_BINDING}
            >
              <SelectTrigger id="gallery-model" className="w-64">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {MODEL_GROUPS.map(([provider, models], index) => (
                  <SelectGroup key={provider}>
                    {index > 0 ? <SelectSeparator /> : null}
                    <SelectLabel>{PROVIDER_LABEL[provider]}</SelectLabel>
                    {models.map((model) => (
                      <SelectItem key={model.binding} value={model.binding}>
                        {model.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
        <div className="flex flex-col gap-5">
          <div className="flex flex-col gap-2">
            <Label htmlFor="gallery-slug">Slug</Label>
            <Input
              id="gallery-slug"
              aria-invalid
              aria-describedby="gallery-slug-error"
              defaultValue="Checkout v2"
            />
            <p id="gallery-slug-error" className="type-body text-destructive">
              Use lowercase letters, digits and single hyphens.
            </p>
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="gallery-password">New password</Label>
            <PasswordInput
              id="gallery-password"
              autoComplete="new-password"
              aria-describedby="gallery-password-rule"
              defaultValue="correct horse battery"
            />
            <p
              id="gallery-password-rule"
              className="type-body text-muted-foreground"
            >
              At least 8 characters. Not your email or a common password.
            </p>
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="gallery-token">Workspace id</Label>
            <Input
              id="gallery-token"
              disabled
              readOnly
              value="ws_01j9xk3m4np6q7r8s9t0v1w2x3"
            />
          </div>
          <div className="flex items-center gap-2">
            <Checkbox id="gallery-remind" defaultChecked />
            <Label htmlFor="gallery-remind">
              Email me when an invitation expires
            </Label>
          </div>
          <div className="flex items-center gap-2">
            <Switch id="gallery-digest" defaultChecked />
            <Label htmlFor="gallery-digest">Weekly summary</Label>
          </div>
          <div className="flex items-center gap-2">
            <Switch id="gallery-compact" size="sm" />
            <Label htmlFor="gallery-compact">Compact rows</Label>
          </div>
        </div>
      </div>
      <SpecimenGrid>
        <Specimen title="RadioGroup" note="default: the invite dialog's role">
          <div className="flex flex-col gap-3">
            <span id={roleLabel} className="type-label text-muted-foreground">
              Role
            </span>
            <RadioGroup
              aria-labelledby={roleLabel}
              value={role}
              onValueChange={(next) => setRole(next as string)}
            >
              {GRANTABLE_ROLES.map((value) => (
                <label key={value} className="flex items-start gap-2 text-sm">
                  <RadioGroupItem value={value} className="mt-0.5" />
                  <span className="flex flex-col">
                    <span className="font-medium">{humanizeState(value)}</span>
                    <span className="text-xs text-muted-foreground">
                      {ROLE_SUMMARY[value]}
                    </span>
                  </span>
                </label>
              ))}
            </RadioGroup>
          </div>
        </Specimen>
        <Specimen
          title="RadioGroup swatch"
          note="A colour choice: a label's or a theme's dots"
        >
          <div className="flex flex-col gap-3">
            <span id={colorLabel} className="type-label text-muted-foreground">
              Colour
            </span>
            <RadioGroup
              aria-labelledby={colorLabel}
              value={color}
              onValueChange={(next) => setColor(next as string)}
              className="flex flex-wrap gap-3"
            >
              {CHART_SWATCHES.map(({ token, className }) => (
                <RadioGroupItem
                  key={token}
                  value={token}
                  variant="swatch"
                  aria-label={token.replace("chart-", "Chart ")}
                  className={className}
                />
              ))}
            </RadioGroup>
          </div>
        </Specimen>
      </SpecimenGrid>
    </GallerySection>
  )
}

export function TabsSection() {
  return (
    <GallerySection
      id="tabs"
      title="Line tabs by default"
      description="Quiet labels with a 2px ink rule on the divider. pill is the segmented control for a compact toolbar. A page's tabs bound to routes are RouteTabs (Settings)."
    >
      <SpecimenGrid>
        <Tabs defaultValue="overview">
          <TabsList>
            <TabsTrigger value="overview">Overview</TabsTrigger>
            <TabsTrigger value="members">Members</TabsTrigger>
            <TabsTrigger value="activity">Activity</TabsTrigger>
            <TabsTrigger value="billing" disabled>
              Billing
            </TabsTrigger>
          </TabsList>
          <TabsContent value="overview" className="text-muted-foreground">
            The project&apos;s details and who created it.
          </TabsContent>
          <TabsContent value="members" className="text-muted-foreground">
            Who can see and change it.
          </TabsContent>
          <TabsContent value="activity" className="text-muted-foreground">
            What changed, newest first.
          </TabsContent>
          <TabsContent value="billing" />
        </Tabs>
        <Tabs defaultValue="week">
          <TabsList variant="pill">
            <TabsTrigger value="day">Day</TabsTrigger>
            <TabsTrigger value="week">Week</TabsTrigger>
            <TabsTrigger value="month">Month</TabsTrigger>
          </TabsList>
          <TabsContent value="day" className="text-muted-foreground">
            Last 24 hours
          </TabsContent>
          <TabsContent value="week" className="text-muted-foreground">
            Last 7 days
          </TabsContent>
          <TabsContent value="month" className="text-muted-foreground">
            Last 30 days
          </TabsContent>
        </Tabs>
      </SpecimenGrid>
      <Specimen title="Vertical" note="orientation=vertical">
        <Tabs
          defaultValue="general"
          orientation="vertical"
          className="flex-row"
        >
          <TabsList>
            <TabsTrigger value="general">General</TabsTrigger>
            <TabsTrigger value="members">Members</TabsTrigger>
          </TabsList>
          <TabsContent value="general" className="text-muted-foreground">
            Name, slug and the danger zone.
          </TabsContent>
          <TabsContent value="members" className="text-muted-foreground">
            Who can reach the workspace.
          </TabsContent>
        </Tabs>
      </Specimen>
    </GallerySection>
  )
}

const INVOICES = [
  {
    period: "September 2026, Pro with 12 seats",
    number: "INV-0042",
    status: "Open",
    seats: 12,
    cents: 14_400,
  },
  {
    period: "August 2026, Pro with 9 seats",
    number: "INV-0041",
    status: "Paid",
    seats: 9,
    cents: 10_800,
  },
  {
    period: "July 2026, Pro with 9 seats",
    number: "INV-0040",
    status: "Paid",
    seats: 9,
    cents: 10_800,
  },
] as const

export function TableSection() {
  return (
    <GallerySection
      id="table"
      title="Mono heads, figures to the right"
      description="Column heads are the 11px mono label; a numeric column is right-aligned and tabular. Rows are 36px with a muted hover. A cell holds one line unless it wraps (the Period column), for a table that must fit a phone. The Members table under Screens is the same primitive."
    >
      <div className="rounded-lg border border-border">
        <Table>
          <TableCaption className="pb-3">
            Three invoices, costed in cents.
          </TableCaption>
          <TableHeader>
            <TableRow>
              <TableHead className="pl-4">Period</TableHead>
              <TableHead>Invoice</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="text-right">Seats</TableHead>
              <TableHead className="pr-4 text-right">Amount</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {INVOICES.map((invoice) => (
              <TableRow key={invoice.number}>
                <TableCell wrap className="pl-4 font-medium">
                  {invoice.period}
                </TableCell>
                <TableCell className="font-mono text-xs text-muted-foreground">
                  {invoice.number}
                </TableCell>
                <TableCell>
                  <Badge variant="mono">{invoice.status}</Badge>
                </TableCell>
                <TableCell
                  data-numeric
                  className="text-right text-muted-foreground"
                >
                  {invoice.seats}
                </TableCell>
                <TableCell data-numeric className="pr-4 text-right">
                  {formatCents(invoice.cents)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
          <TableFooter>
            <TableRow>
              <TableCell className="pl-4" colSpan={4}>
                Total
              </TableCell>
              <TableCell data-numeric className="pr-4 text-right">
                {formatCents(
                  INVOICES.reduce((sum, invoice) => sum + invoice.cents, 0)
                )}
              </TableCell>
            </TableRow>
          </TableFooter>
        </Table>
      </div>
    </GallerySection>
  )
}

const SPARK = [4, 6, 5, 8, 7, 11, 9, 12, 14, 13, 16, 18]

function Sparkline() {
  return (
    <>
      {SPARK.map((value, index) => (
        <span
          key={index}
          className="flex-1 rounded-xs bg-current opacity-70"
          style={{ height: `${(value / 18) * 100}%` }}
        />
      ))}
    </>
  )
}

export function CardsSection() {
  return (
    <GallerySection
      id="cards"
      title="Cards, stats and metric tiles"
      description="A card is a 1px line on the card surface with --card-spacing inside. Stat stacks a mono label, the figure and a tinted delta; MetricCard is the dashboard tile built from it."
    >
      <div className="grid gap-4 md:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle>Checkout v2</CardTitle>
            <CardDescription>Fewer abandoned checkouts.</CardDescription>
            <CardAction>
              <Badge variant="mono">Active</Badge>
            </CardAction>
          </CardHeader>
          <CardContent className="type-body text-muted-foreground">
            CardHeader, CardTitle, CardDescription and CardAction.
          </CardContent>
          <CardFooter className="justify-end">
            <Button size="sm" variant="outline">
              Open
            </Button>
          </CardFooter>
        </Card>
        <Card>
          <CardContent>
            <Stat>
              <StatLabel>Sign-ups</StatLabel>
              <StatValue>1,284</StatValue>
              <StatFooter>
                <StatDelta tone="positive">
                  <ArrowUpRightIcon aria-hidden />
                  +18.6%
                </StatDelta>
                vs last week
              </StatFooter>
              <StatSparkline>
                <Sparkline />
              </StatSparkline>
            </Stat>
          </CardContent>
        </Card>
        <Card size="sm">
          <CardContent className="grid grid-cols-2 gap-3">
            <Stat>
              <StatLabel>AI spend</StatLabel>
              <StatValue size="sm">{formatCents(246_275)}</StatValue>
              <StatDelta tone="negative">
                <ArrowUpRightIcon aria-hidden />
                +4.1%
              </StatDelta>
            </Stat>
            <Stat>
              <StatLabel>Churn</StatLabel>
              <StatValue size="sm">{formatPercent(0.021)}</StatValue>
              <StatDelta tone="neutral">
                <ArrowDownRightIcon aria-hidden />
                flat
              </StatDelta>
            </Stat>
          </CardContent>
        </Card>
      </div>
      <Specimen title="Stat lg" note="Marketing proof points">
        <Stat>
          <StatLabel>Workspaces created</StatLabel>
          <StatValue size="lg">12,408</StatValue>
        </Stat>
      </Specimen>
      <MetricCardGrid>
        <MetricCard
          label="Members"
          value="1,284"
          delta="+18.6%"
          deltaTone="positive"
          hint="vs last week"
        />
        <MetricCard
          label="AI spend"
          value={formatCents(246_275)}
          delta="+4.1%"
          deltaTone="negative"
          hint="this month"
        />
        <MetricCard
          label="Invites accepted"
          value={formatPercent(0.925)}
          hint="within a week"
          sparkline={<Sparkline />}
        />
        <MetricCard
          size="sm"
          label="Open invitations"
          value="3"
          hint="waiting on a reply"
        />
      </MetricCardGrid>
    </GallerySection>
  )
}
