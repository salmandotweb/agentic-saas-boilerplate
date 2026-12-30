"use client"

import { AUDIT_EVENT } from "@acme/shared/constants/enums"
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@acme/ui/components/accordion"
import {
  Avatar,
  AvatarBadge,
  AvatarFallback,
  AvatarGroup,
  AvatarGroupCount,
} from "@acme/ui/components/avatar"
import {
  Breadcrumb,
  BreadcrumbEllipsis,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@acme/ui/components/breadcrumb"
import { Button } from "@acme/ui/components/button"
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  CommandShortcut,
} from "@acme/ui/components/command"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@acme/ui/components/dialog"
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@acme/ui/components/dropdown-menu"
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@acme/ui/components/popover"
import {
  Progress,
  ProgressLabel,
  ProgressValue,
} from "@acme/ui/components/progress"
import { ScrollArea } from "@acme/ui/components/scroll-area"
import { Separator } from "@acme/ui/components/separator"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@acme/ui/components/sheet"
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  SidebarProvider,
} from "@acme/ui/components/sidebar"
import { toast, Toaster } from "@acme/ui/components/sonner"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@acme/ui/components/tooltip"
import {
  ArchiveIcon,
  FolderKanbanIcon,
  InfoIcon,
  LayoutDashboardIcon,
  LifeBuoyIcon,
  MoreHorizontalIcon,
  SettingsIcon,
  Trash2Icon,
  UserPlusIcon,
  UsersRoundIcon,
} from "lucide-react"
import { useState } from "react"

import type { Theme } from "../contrast"
import {
  GalleryRow,
  GallerySection,
  Specimen,
  SpecimenGrid,
} from "../gallery-kit"

/**
 * The gallery's own toaster. The root layout's follows the saved theme, and
 * the gallery's switch never changes that, so the section mounts the same
 * Toaster under an id of its own and themes it from the switch.
 */
const GALLERY_TOASTER = "design-system"

export function OverlaysSection() {
  const [showArchived, setShowArchived] = useState(true)
  const [density, setDensity] = useState("comfortable")

  return (
    <GallerySection
      id="overlays"
      title="Dialogs, sheets, menus"
      description="What floats over the page is the popover surface with a 1px ring. A dialog and a sheet share one header and footer; Escape closes each, and focus returns to what opened it. A destructive confirmation is DangerConfirm (Settings)."
    >
      <GalleryRow label="Dialog">
        <Dialog>
          <DialogTrigger render={<Button variant="outline" />}>
            Rename project
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Rename Checkout v2?</DialogTitle>
              <DialogDescription>
                The slug stays as it is unless you change it too; nothing that
                links to the project breaks.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <DialogClose render={<Button variant="outline" />}>
                Cancel
              </DialogClose>
              <Button>Rename</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </GalleryRow>
      <GalleryRow label="Sheet">
        <Sheet>
          <SheetTrigger render={<Button variant="outline" />}>
            Open project details
          </SheetTrigger>
          <SheetContent>
            <SheetHeader>
              <SheetTitle>Checkout v2</SheetTitle>
              <SheetDescription>
                Active · created by Ada Okafor · 3 people can edit it
              </SheetDescription>
            </SheetHeader>
            <div className="flex flex-col gap-3 px-4">
              <Progress value={2} max={3}>
                <ProgressLabel>Active projects on Free</ProgressLabel>
                <ProgressValue />
              </Progress>
            </div>
            <SheetFooter>
              <Button>Open settings</Button>
            </SheetFooter>
          </SheetContent>
        </Sheet>
      </GalleryRow>
      <GalleryRow label="Dropdown menu">
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button variant="outline" />}>
            <MoreHorizontalIcon aria-hidden data-icon="inline-start" />
            Project actions
          </DropdownMenuTrigger>
          <DropdownMenuContent className="w-60">
            <DropdownMenuGroup>
              <DropdownMenuLabel>Checkout v2</DropdownMenuLabel>
              <DropdownMenuItem>
                <SettingsIcon aria-hidden />
                Settings
                <DropdownMenuShortcut>G S</DropdownMenuShortcut>
              </DropdownMenuItem>
              <DropdownMenuSub>
                <DropdownMenuSubTrigger>
                  <UserPlusIcon aria-hidden />
                  Invite
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent>
                  <DropdownMenuItem>As a member</DropdownMenuItem>
                  <DropdownMenuItem>As a viewer</DropdownMenuItem>
                </DropdownMenuSubContent>
              </DropdownMenuSub>
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuLabel>View</DropdownMenuLabel>
              <DropdownMenuCheckboxItem
                checked={showArchived}
                onCheckedChange={setShowArchived}
              >
                Show archived
              </DropdownMenuCheckboxItem>
              <DropdownMenuRadioGroup
                value={density}
                onValueChange={setDensity}
              >
                <DropdownMenuRadioItem value="comfortable">
                  Comfortable
                </DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="compact">
                  Compact
                </DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuItem>
              <ArchiveIcon aria-hidden />
              Archive…
            </DropdownMenuItem>
            <DropdownMenuItem variant="destructive">
              <Trash2Icon aria-hidden />
              Delete…
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </GalleryRow>
      <GalleryRow label="Popover">
        <Popover>
          <PopoverTrigger render={<Button variant="outline" />}>
            Seat usage
          </PopoverTrigger>
          <PopoverContent>
            <PopoverHeader>
              <PopoverTitle>Seats on Free</PopoverTitle>
              <PopoverDescription>
                Members and open invitations each hold one.
              </PopoverDescription>
            </PopoverHeader>
            <ul className="flex flex-col gap-1 text-xs">
              {[
                ["Members", "2", "bg-chart-1"],
                ["Open invitations", "1", "bg-chart-3"],
                ["Free", "0", "bg-chart-5"],
              ].map(([what, count, fill]) => (
                <li key={what} className="flex items-center gap-2">
                  <span aria-hidden className={`size-2 rounded-full ${fill}`} />
                  <span className="flex-1">{what}</span>
                  <span data-numeric>{count}</span>
                </li>
              ))}
            </ul>
          </PopoverContent>
        </Popover>
      </GalleryRow>
      <GalleryRow label="Tooltip">
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant="outline"
                size="icon"
                aria-label="What is a workspace?"
              />
            }
          >
            <InfoIcon aria-hidden />
          </TooltipTrigger>
          <TooltipContent>
            Where your team, its projects and its billing live.
          </TooltipContent>
        </Tooltip>
      </GalleryRow>
    </GallerySection>
  )
}

export function CommandSection() {
  const [open, setOpen] = useState(false)

  return (
    <GallerySection
      id="command"
      title="Command palette"
      description="CommandDialog is the ⌘K palette: results grouped under mono headings, keyboard hints on the right, the arrow keys to move and Enter to go. The list below is the same parts inline."
    >
      <SpecimenGrid>
        <Specimen title="Inline" note="Command, CommandInput, CommandList">
          <Command
            label="Search pages and actions"
            className="border border-border"
          >
            <CommandInput placeholder="Search pages and actions" />
            <CommandList>
              <CommandEmpty>
                Nothing matches. Try a page or a proj_ id.
              </CommandEmpty>
              <CommandGroup heading="Pages">
                <CommandItem>
                  <LayoutDashboardIcon aria-hidden />
                  Dashboard
                  <CommandShortcut>G D</CommandShortcut>
                </CommandItem>
                <CommandItem>
                  <FolderKanbanIcon aria-hidden />
                  Projects
                  <CommandShortcut>G P</CommandShortcut>
                </CommandItem>
              </CommandGroup>
              <CommandSeparator />
              <CommandGroup heading="Actions">
                <CommandItem>
                  <UserPlusIcon aria-hidden />
                  Invite a member
                </CommandItem>
              </CommandGroup>
            </CommandList>
          </Command>
        </Specimen>
        <Specimen title="Dialog" note="What ⌘K opens">
          <Button variant="outline" onClick={() => setOpen(true)}>
            Open the palette
          </Button>
          <CommandDialog open={open} onOpenChange={setOpen}>
            <CommandInput placeholder="Search…" />
            <CommandList>
              <CommandEmpty>Nothing matches.</CommandEmpty>
              <CommandGroup heading="Pages">
                <CommandItem onSelect={() => setOpen(false)}>
                  <UsersRoundIcon aria-hidden />
                  Members
                </CommandItem>
                <CommandItem onSelect={() => setOpen(false)}>
                  <SettingsIcon aria-hidden />
                  Settings
                </CommandItem>
              </CommandGroup>
            </CommandList>
          </CommandDialog>
        </Specimen>
      </SpecimenGrid>
    </GallerySection>
  )
}

export function DisclosureSection() {
  return (
    <GallerySection
      id="disclosure"
      title="Accordion, scroll area, separator"
      description="The accordion's plus turns to a minus, with no underline on hover. A scroll area keeps a long list inside its panel and can be scrolled from the keyboard once focused."
    >
      <Accordion defaultValue={["workspace"]} className="max-w-2xl">
        <AccordionItem value="workspace">
          <AccordionTrigger>What is a workspace?</AccordionTrigger>
          <AccordionContent>
            Where a team works together: its members and their roles, its
            projects, its plan and its audit log. You can belong to several.
          </AccordionContent>
        </AccordionItem>
        <AccordionItem value="move">
          <AccordionTrigger>
            Can I move a project to another workspace?
          </AccordionTrigger>
          <AccordionContent>
            Not yet. Archive it here and create it again where it belongs.
          </AccordionContent>
        </AccordionItem>
        <AccordionItem value="undo">
          <AccordionTrigger>Can I undo deleting a project?</AccordionTrigger>
          <AccordionContent>
            No. Archive it instead if you might want it back.
          </AccordionContent>
        </AccordionItem>
      </Accordion>
      <SpecimenGrid>
        <Specimen title="ScrollArea" note="A bounded list">
          <ScrollArea className="h-40 rounded-md border border-border">
            <ul className="flex flex-col divide-y divide-border text-sm">
              {Array.from({ length: 14 }, (_, index) => (
                <li key={index} className="px-3 py-2">
                  event {String(index + 1).padStart(2, "0")} ·{" "}
                  {AUDIT_EVENT[index % AUDIT_EVENT.length]}
                </li>
              ))}
            </ul>
          </ScrollArea>
        </Specimen>
        <Specimen title="Separator" note="Horizontal and vertical">
          <div className="flex flex-col gap-3">
            <div className="flex h-5 items-center gap-3 text-sm text-muted-foreground">
              <span>12 projects</span>
              <Separator orientation="vertical" />
              <span>3 members</span>
              <Separator orientation="vertical" />
              <span>$6.12</span>
            </div>
            <Separator />
            <span className="text-sm text-muted-foreground">
              Below the rule
            </span>
          </div>
        </Specimen>
      </SpecimenGrid>
    </GallerySection>
  )
}

export function NavigationSection() {
  return (
    <GallerySection
      id="navigation"
      title="The Sidebar primitive and the breadcrumb"
      description="The shell's rail (Screens → Shell) is the app's own AppSidebar; the Sidebar primitive below is the package's composable version, with an ink label on the active row, never a filled bar. The app has no breadcrumb — the switcher is the location — so Breadcrumb is here for surfaces outside it, such as the docs."
    >
      <div className="h-[26rem] overflow-hidden rounded-lg border border-border">
        <SidebarProvider className="h-full min-h-0">
          <Sidebar
            collapsible="none"
            className="h-full border-r border-sidebar-border"
          >
            <SidebarHeader className="px-3 py-3 text-sm font-medium">
              Northwind
            </SidebarHeader>
            <SidebarContent>
              <SidebarGroup>
                <SidebarGroupLabel>Workspace</SidebarGroupLabel>
                <SidebarGroupContent>
                  <SidebarMenu>
                    <SidebarMenuItem>
                      <SidebarMenuButton
                        isActive
                        render={<a href="#navigation" />}
                      >
                        <LayoutDashboardIcon aria-hidden />
                        <span>Dashboard</span>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                    <SidebarMenuItem>
                      <SidebarMenuButton render={<a href="#navigation" />}>
                        <FolderKanbanIcon aria-hidden />
                        <span>Projects</span>
                      </SidebarMenuButton>
                      <SidebarMenuSub>
                        <SidebarMenuSubItem>
                          <SidebarMenuSubButton href="#navigation">
                            Checkout v2
                          </SidebarMenuSubButton>
                        </SidebarMenuSubItem>
                        <SidebarMenuSubItem>
                          <SidebarMenuSubButton href="#navigation">
                            First project
                          </SidebarMenuSubButton>
                        </SidebarMenuSubItem>
                      </SidebarMenuSub>
                    </SidebarMenuItem>
                    <SidebarMenuItem>
                      <SidebarMenuButton render={<a href="#navigation" />}>
                        <UsersRoundIcon aria-hidden />
                        <span>Members</span>
                      </SidebarMenuButton>
                      <SidebarMenuBadge>3</SidebarMenuBadge>
                    </SidebarMenuItem>
                  </SidebarMenu>
                </SidebarGroupContent>
              </SidebarGroup>
            </SidebarContent>
            <SidebarFooter>
              <SidebarMenu>
                <SidebarMenuItem>
                  <SidebarMenuButton render={<a href="#navigation" />}>
                    <LifeBuoyIcon aria-hidden />
                    <span>Support</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              </SidebarMenu>
            </SidebarFooter>
          </Sidebar>
          <SidebarInset className="min-h-0 p-4">
            <Breadcrumb>
              <BreadcrumbList>
                <BreadcrumbItem>
                  <BreadcrumbLink href="#navigation">Docs</BreadcrumbLink>
                </BreadcrumbItem>
                <BreadcrumbSeparator />
                <BreadcrumbItem>
                  <BreadcrumbEllipsis />
                </BreadcrumbItem>
                <BreadcrumbSeparator />
                <BreadcrumbItem>
                  <BreadcrumbPage>Workspaces and roles</BreadcrumbPage>
                </BreadcrumbItem>
              </BreadcrumbList>
            </Breadcrumb>
            <p className="mt-4 max-w-md type-body text-muted-foreground">
              SidebarProvider, Sidebar, SidebarGroup, SidebarMenuButton,
              SidebarMenuSub and SidebarMenuBadge, with SidebarInset beside
              them.
            </p>
          </SidebarInset>
        </SidebarProvider>
      </div>
    </GallerySection>
  )
}

export function FeedbackSection({ theme }: { theme: Theme | null }) {
  return (
    <GallerySection
      id="feedback"
      title="Progress, avatars, toasts"
      description="A toast reports an action whose control has already closed — a switch, a sign-out; a saved form changes the page instead and never toasts. Skeletons are under States."
    >
      <GalleryRow label="Progress" className="max-w-md">
        <Progress value={64} className="w-full">
          <ProgressLabel>AI credits used this month</ProgressLabel>
          <ProgressValue />
        </Progress>
      </GalleryRow>
      <GalleryRow label="Avatar">
        <Avatar size="sm">
          <AvatarFallback>AO</AvatarFallback>
        </Avatar>
        <Avatar>
          <AvatarFallback>SR</AvatarFallback>
        </Avatar>
        <Avatar size="lg">
          <AvatarFallback>MD</AvatarFallback>
          <AvatarBadge />
        </Avatar>
        <AvatarGroup>
          <Avatar>
            <AvatarFallback>AO</AvatarFallback>
          </Avatar>
          <Avatar>
            <AvatarFallback>SR</AvatarFallback>
          </Avatar>
          <AvatarGroupCount>+4</AvatarGroupCount>
        </AvatarGroup>
      </GalleryRow>
      <GalleryRow label="Toast">
        <Button
          variant="outline"
          onClick={() =>
            toast.success("Invitation sent", {
              description: "lee@example.com can join as a member.",
              toasterId: GALLERY_TOASTER,
            })
          }
        >
          Success toast
        </Button>
        <Button
          variant="outline"
          onClick={() =>
            toast.error("The workspace did not switch", {
              description:
                "Acme could not be reached. Check your connection and try again.",
              toasterId: GALLERY_TOASTER,
            })
          }
        >
          Failure toast
        </Button>
        <Toaster
          id={GALLERY_TOASTER}
          theme={theme ?? "system"}
          containerAriaLabel="Gallery notifications"
        />
      </GalleryRow>
    </GallerySection>
  )
}
