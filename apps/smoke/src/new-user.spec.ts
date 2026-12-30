import { randomBytes } from "node:crypto"

import { expect, test } from "playwright/test"

import { waitForMailLink } from "./mail-log.js"
import { services } from "./services.js"

/**
 * The path every new user takes, in a real browser against the built web
 * app, the API and the worker: the marketing page, sign-up, the emailed
 * verification link, the app, a first Project, sign-out and sign-in.
 *
 * It asserts on what a person sees — roles, labels and text — so a restyle
 * leaves it alone and a broken step fails it. Copy a project rewrites (the
 * hero's call to action) is named once, here.
 */
test("a new user signs up, verifies, creates a project and signs back in", async ({
  page,
}) => {
  // A domain of this run's own: the worker's log masks the address to its
  // first letter and its domain, and the domain is how the run finds its mail.
  const run = randomBytes(4).toString("hex")
  const domain = `smoke-${run}.test`
  const email = `new.user@${domain}`
  const password = `Smoke-${randomBytes(12).toString("base64url")}`
  const projectName = `Launch plan ${run}`

  const sidebar = page.getByRole("complementary", { name: "Primary" })
  const main = page.getByRole("main")
  const dashboard = page.getByRole("heading", {
    name: "Dashboard",
    exact: true,
  })
  // The shell's notice to an account whose address is not confirmed yet. It
  // is drawn with the shell, so once a page of the app is up it is there or
  // it is not.
  const unverified = page.getByRole("region", { name: "Email verification" })

  await test.step("opens the marketing page", async () => {
    await page.goto("/")
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible()
    await page
      .getByRole("banner")
      .getByRole("button", { name: "Start free" })
      .click()
  })

  await test.step("signs up with a fresh address", async () => {
    await expect(page).toHaveURL(/\/sign-up$/)
    await page.getByLabel("Name", { exact: true }).fill("Smoke Tester")
    await page.getByLabel("Work email", { exact: true }).fill(email)
    await page.getByLabel("Password", { exact: true }).fill(password)
    await page.getByRole("button", { name: "Create account" }).click()

    await expect(page).toHaveURL(/\/dashboard$/)
    await expect(dashboard).toBeVisible()
    await expect(unverified).toContainText(email)
  })

  await test.step("follows the verification link the worker logged", async () => {
    const link = await waitForMailLink(services().workerLog, {
      template: "verify-email",
      domain,
    })
    await page.goto(link)

    await expect(page).toHaveURL(/\/dashboard$/)
    await expect(dashboard).toBeVisible()
    await expect(unverified).toHaveCount(0)
  })

  await test.step("creates a first project and sees it in the list", async () => {
    await sidebar.getByRole("link", { name: "Projects", exact: true }).click()
    await expect(page).toHaveURL(/\/projects$/)
    // A Workspace with no Projects offers the action in its empty state.
    await main.getByRole("button", { name: "New project" }).click()
    const dialog = page.getByRole("dialog", { name: "New project" })
    await dialog.getByLabel("Name", { exact: true }).fill(projectName)
    await dialog.getByRole("button", { name: "Create project" }).click()

    // The new Project's overview opens and the dialog is gone.
    await expect(page).toHaveURL(/\/projects\/proj_[^/]+$/)
    await expect(
      page.getByRole("heading", { name: projectName, level: 1 })
    ).toBeVisible()
    await expect(dialog).toHaveCount(0)

    await sidebar.getByRole("link", { name: "Projects", exact: true }).click()
    await expect(page).toHaveURL(/\/projects$/)
    await expect(main.getByRole("link", { name: projectName })).toBeVisible()
  })

  await test.step("signs out", async () => {
    await page.getByRole("button", { name: "Account menu" }).click()
    await page.getByRole("menuitem", { name: "Sign out" }).click()
    await expect(page).toHaveURL(/\/sign-in(\?|$)/)
  })

  await test.step("signs back in and finds the project", async () => {
    await page.getByLabel("Email", { exact: true }).fill(email)
    await page.getByLabel("Password", { exact: true }).fill(password)
    await page.getByRole("button", { name: "Sign in", exact: true }).click()

    await expect(page).toHaveURL(/\/dashboard$/)
    await expect(dashboard).toBeVisible()
    await expect(unverified).toHaveCount(0)
    await sidebar.getByRole("link", { name: "Projects", exact: true }).click()
    await expect(main.getByRole("link", { name: projectName })).toBeVisible()
  })
})
