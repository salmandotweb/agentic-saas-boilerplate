import { SUPPORT_EMAIL } from "@acme/shared/constants/app"
import { fireEvent, render, screen, within } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { PASSWORD_RULE } from "@/features/auth/components/auth-form"

import { profileValues } from "../account-form"
import {
  ACCOUNT_DELETION_CONSEQUENCE,
  AccountDangerZone,
} from "./account-danger-zone"
import { PasswordForm } from "./password-form"
import { PreferencesForm } from "./preferences-form"
import { ProfileForm } from "./profile-form"

/**
 * `/account` and `/account/security`'s forms (scope 01 § UI): each sends
 * only what changed, says a refusal where it belongs, and — for the delete —
 * never acts on one click.
 */

const ADA = profileValues({ name: "Ada Lovelace", avatar_url: null })

function profile(overrides: Partial<Parameters<typeof ProfileForm>[0]> = {}) {
  const onSubmit = vi.fn()
  render(
    <ProfileForm
      saved={ADA}
      email="ada@example.com"
      status="idle"
      serverErrors={{}}
      failure={null}
      notice={null}
      onSubmit={onSubmit}
      {...overrides}
    />
  )
  return onSubmit
}

describe("ProfileForm", () => {
  it("saves nothing until something changes, then only the change", () => {
    const onSubmit = profile()
    const save = screen.getByRole("button", { name: "Save changes" })
    expect(save).toBeDisabled()

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Ada King" },
    })
    fireEvent.click(save)
    expect(onSubmit).toHaveBeenCalledWith({ name: "Ada King" })
  })

  it("refuses an avatar that is not https before sending it", () => {
    const onSubmit = profile()
    fireEvent.change(screen.getByLabelText("Avatar"), {
      target: { value: "http://images.example.com/ada.png" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }))

    expect(onSubmit).not.toHaveBeenCalled()
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Use an https:// image address."
    )
    expect(screen.getByLabelText("Avatar")).toHaveAttribute(
      "aria-invalid",
      "true"
    )
  })

  it("clears the avatar with null", () => {
    const onSubmit = profile({
      saved: profileValues({
        name: "Ada",
        avatar_url: "https://images.example.com/ada.png",
      }),
    })
    fireEvent.change(screen.getByLabelText("Avatar"), { target: { value: "" } })
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }))
    expect(onSubmit).toHaveBeenCalledWith({ avatar_url: null })
  })

  it("shows the sign-in address without offering to change it", () => {
    profile()
    expect(screen.getByText("ada@example.com")).toBeInTheDocument()
    expect(
      screen.queryByRole("textbox", { name: /email/i })
    ).not.toBeInTheDocument()
  })

  it("puts the API's refusal under its field", () => {
    profile({ serverErrors: { name: "Use at most 120 characters." } })
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Use at most 120 characters."
    )
  })

  it("says how to change the sign-in address, which has no form of its own", () => {
    profile()
    expect(screen.getByText(/You sign in with it\./)).toHaveTextContent(
      "You sign in with it. To change it, contact support."
    )
    expect(
      screen.getByRole("link", { name: "contact support" })
    ).toHaveAttribute("href", `mailto:${SUPPORT_EMAIL}`)
  })
})

describe("PreferencesForm", () => {
  function preferences(
    onSubmit = vi.fn(),
    overrides: Partial<Parameters<typeof PreferencesForm>[0]> = {}
  ) {
    render(
      <PreferencesForm
        saved={{ timezone: "browser", theme: "system" }}
        timeZones={["Asia/Tokyo", "Europe/London"]}
        status="idle"
        failure={null}
        notice="Saved."
        onSubmit={onSubmit}
        {...overrides}
      />
    )
    return onSubmit
  }

  it("names the zone select and the three themes", () => {
    preferences()
    expect(screen.getByLabelText("Time zone")).toHaveTextContent(
      "Browser default"
    )
    // The zone's line is its description, heard before anything is picked.
    expect(screen.getByLabelText("Time zone")).toHaveAccessibleDescription(
      "Dates and times show in this zone."
    )
    const themes = screen.getByRole("radiogroup", { name: "Theme" })
    expect(
      within(themes)
        .getAllByRole("radio")
        .map((radio) => radio.closest("label")?.textContent)
    ).toEqual(["Match this device", "Light", "Dark"])
  })

  it("names the zone this browser's option stands for, once the browser has said", () => {
    preferences(vi.fn(), { browserZone: "Europe/London" })
    expect(screen.getByLabelText("Time zone")).toHaveTextContent(
      "Browser default (Europe / London)"
    )
  })

  it("shows a chosen zone with its offset from UTC", () => {
    // Tokyo keeps no summer time, so its offset holds all year.
    preferences(vi.fn(), {
      saved: { timezone: "Asia/Tokyo", theme: "system" },
    })
    expect(screen.getByLabelText("Time zone")).toHaveTextContent(
      "Asia / Tokyo (GMT+09:00)"
    )
  })

  it("promises the time zone and the theme follow the account to another browser", () => {
    preferences()
    // The stored theme is applied as the shell mounts at sign-in (item 15).
    expect(
      screen.getByText("These follow you to every browser you use.")
    ).toBeInTheDocument()
  })

  it("sends the theme that changed, and says what the last save did", () => {
    const onSubmit = preferences()
    expect(screen.getByRole("status")).toHaveTextContent("Saved.")

    fireEvent.click(screen.getByRole("radio", { name: "Dark" }))
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }))
    expect(onSubmit).toHaveBeenCalledWith({ theme: "dark" })
  })
})

describe("PasswordForm", () => {
  function password(
    overrides: Partial<Parameters<typeof PasswordForm>[0]> = {}
  ) {
    const onSubmit = vi.fn()
    render(
      <PasswordForm
        status="idle"
        serverErrors={{}}
        failure={null}
        notice={null}
        onSubmit={onSubmit}
        {...overrides}
      />
    )
    return onSubmit
  }

  it("says a change signs out every other browser before it is pressed", () => {
    password()
    expect(
      screen.getByText("Changing it signs out every other browser.")
    ).toBeInTheDocument()
  })

  it("offers a way on when the current password is forgotten", () => {
    password()
    expect(
      screen.getByRole("link", {
        name: "Forgot it, or never set one? Reset by email",
      })
    ).toHaveAttribute("href", "/reset")
  })

  it("says the rule to the new password's field, and tells its two toggles apart", () => {
    password()
    expect(screen.getByLabelText("New password")).toHaveAccessibleDescription(
      PASSWORD_RULE
    )
    expect(
      screen.getByRole("button", { name: "Show current password" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Show new password" })
    ).toBeInTheDocument()
  })

  it("keeps the rule beside a refusal, which it describes too", () => {
    password({ serverErrors: { password: "That password is too common." } })
    expect(screen.getByLabelText("New password")).toHaveAccessibleDescription(
      `${PASSWORD_RULE} That password is too common.`
    )
  })

  it("asks for both passwords, as the browser's password manager reads them", () => {
    const onSubmit = password()
    expect(screen.getByLabelText("Current password")).toHaveAttribute(
      "autocomplete",
      "current-password"
    )
    expect(screen.getByLabelText("New password")).toHaveAttribute(
      "autocomplete",
      "new-password"
    )

    fireEvent.click(screen.getByRole("button", { name: "Change password" }))
    expect(onSubmit).not.toHaveBeenCalled()
    expect(
      screen.getAllByRole("alert").map((alert) => alert.textContent)
    ).toEqual(["Enter your current password.", "Enter a new password."])

    fireEvent.change(screen.getByLabelText("Current password"), {
      target: { value: "correct horse battery staple" },
    })
    fireEvent.change(screen.getByLabelText("New password"), {
      target: { value: "a brand new passphrase" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Change password" }))
    expect(onSubmit).toHaveBeenCalledWith({
      current_password: "correct horse battery staple",
      password: "a brand new passphrase",
    })
  })

  it("puts a wrong current password under its field, and a lockout above the form", () => {
    password({
      serverErrors: { current_password: "That is not your current password." },
      failure: "Too many attempts. Try again in 10 minutes.",
    })
    expect(
      screen.getAllByRole("alert").map((alert) => alert.textContent)
    ).toEqual([
      "Too many attempts. Try again in 10 minutes.",
      "That is not your current password.",
    ])
  })
})

describe("AccountDangerZone", () => {
  it("deletes only once the account's address is typed, stating the consequence twice", async () => {
    const onDelete = vi.fn(() => Promise.resolve())
    render(
      <AccountDangerZone
        email="grace@example.com"
        ownedWorkspaces={[]}
        deleting={false}
        failure={null}
        onDelete={onDelete}
      />
    )
    expect(screen.getByText(ACCOUNT_DELETION_CONSEQUENCE)).toBeInTheDocument()
    // What is erased, and what stays, as removing someone else says it.
    expect(ACCOUNT_DELETION_CONSEQUENCE).toBe(
      "Erases your email, avatar and password. Your name stays in the history of workspaces you worked in."
    )

    fireEvent.click(screen.getByRole("button", { name: "Delete account…" }))
    const dialog = await screen.findByRole("dialog")
    // The row says what it removes; the dialog, that it is for good.
    expect(dialog).toHaveTextContent("Delete your account for good?")
    expect(dialog).toHaveTextContent(ACCOUNT_DELETION_CONSEQUENCE)
    const confirm = within(dialog).getByRole("button", {
      name: "Delete account",
    })
    expect(confirm).toBeDisabled()

    fireEvent.change(within(dialog).getByLabelText(/Type .* to confirm/), {
      target: { value: "grace@example.com" },
    })
    fireEvent.click(confirm)
    expect(onDelete).toHaveBeenCalledOnce()
  })

  const ADA_WORKSPACE = {
    id: "ws_01j9xk3m4np6q7r8s9t0v1w2x3",
    name: "Ada's workspace",
  }
  const ENGINES = { id: "ws_01j9xk3m4np6q7r8s9t0v1w2x5", name: "Engines" }

  it("is disabled while the account owns a Workspace, listing each with the way to its settings", () => {
    const onOpenWorkspace = vi.fn()
    render(
      <AccountDangerZone
        email="ada@example.com"
        ownedWorkspaces={[ADA_WORKSPACE, ENGINES]}
        activeWorkspaceId={ADA_WORKSPACE.id}
        onOpenWorkspace={onOpenWorkspace}
        deleting={false}
        failure={null}
        onDelete={vi.fn()}
      />
    )
    expect(
      screen.getByRole("button", { name: "Delete account…" })
    ).toBeDisabled()
    expect(
      screen.getByText(
        "You own these workspaces. Transfer or delete each one first."
      )
    ).toBeInTheDocument()
    const owned = screen.getByRole("list", { name: "Workspaces you own" })
    expect(
      within(owned)
        .getAllByRole("listitem")
        .map((item) => item.firstChild?.textContent)
    ).toEqual(["Ada's workspace", "Engines"])

    // The active Workspace's settings are `/settings`; another's needs a switch.
    expect(
      within(owned).getByRole("link", {
        name: "Open settings for Ada's workspace",
      })
    ).toHaveAttribute("href", "/settings")
    // Another's says the click moves the whole shell to it.
    const other = within(owned).getByRole("button", {
      name: "Switch to Engines and open its settings",
    })
    expect(other).toHaveTextContent("Switch and open settings")
    fireEvent.click(other)
    expect(onOpenWorkspace).toHaveBeenCalledWith(ENGINES)
  })

  it("says it for one Workspace, and holds the way on while the switch runs", () => {
    render(
      <AccountDangerZone
        email="ada@example.com"
        ownedWorkspaces={[ENGINES]}
        activeWorkspaceId={ADA_WORKSPACE.id}
        openingWorkspaceId={ENGINES.id}
        deleting={false}
        failure={null}
        onDelete={vi.fn()}
      />
    )
    // The page is the account's, and Engines is not the active workspace:
    // the sentence names none, and the list below names it.
    expect(
      screen.getByText("You own a workspace. Transfer or delete it first.")
    ).toBeInTheDocument()
    const opening = screen.getByRole("button", {
      name: "Switch to Engines and open its settings",
    })
    expect(opening).toBeDisabled()
    expect(opening).toHaveTextContent("Switching…")
  })

  it("keeps the API's 409 in the dialog", async () => {
    render(
      <AccountDangerZone
        email="ada@example.com"
        ownedWorkspaces={[]}
        deleting={false}
        failure="You own Ada's workspace. Transfer it to another member or delete it before you delete your account."
        onDelete={vi.fn(() => Promise.reject(new Error("409")))}
      />
    )
    fireEvent.click(screen.getByRole("button", { name: "Delete account…" }))
    const dialog = await screen.findByRole("dialog")
    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      "You own Ada's workspace."
    )
  })
})
