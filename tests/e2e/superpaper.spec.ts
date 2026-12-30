import { expect, test } from "@playwright/test";

test("moves through the mocked magic-code screen with the keyboard", async ({
  page,
}) => {
  await page.goto("/e2e-test?view=auth");
  await page.waitForLoadState("networkidle");
  await page.getByLabel("Email").fill("reader@example.com");
  const sendButton = page.getByRole("button", { name: "Send magic code" });
  await expect(sendButton).toBeEnabled();
  await sendButton.press("Enter");
  await expect(
    page.getByRole("heading", { name: "Check your inbox" }),
  ).toBeVisible();
  await expect(page.getByLabel("Six-digit code")).toBeFocused();
  await page.getByLabel("Six-digit code").fill("123456");
  await expect(page.getByRole("button", { name: "Sign in" })).toBeEnabled();
});

test("opens the sign-in page from the homepage", async ({ page }) => {
  await page.goto("/");
  await expect(
    page.getByRole("link", { name: "Deploy to Cloudflare" }).first(),
  ).toBeVisible();
  await expect(page.getByLabel("Email")).toHaveCount(0);
  await page.getByRole("link", { name: "Sign in" }).click();
  await expect(page).toHaveURL("/sign-in");
  await expect(page.getByLabel("Email")).toBeFocused();
});

test("jumps between the homepage's sections from the sidebar", async ({
  page,
}) => {
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: "Main" });
  for (const name of ["Use cases", "Pricing"]) {
    await nav.getByRole("link", { name }).click();
    await expect(page.getByRole("region", { name })).toBeInViewport();
    await expect(nav.getByRole("link", { name })).toHaveAttribute(
      "aria-current",
      "location",
    );
  }
  // An address with a section opens there.
  await page.reload();
  await expect(
    page.getByRole("heading", { level: 2, name: "Pricing" }),
  ).toBeInViewport();
  await nav.getByRole("link", { name: "Home" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toBeInViewport();
});

test("opens a use case's sample tables from its card", async ({ page }) => {
  await page.goto("/");
  const card = page.getByRole("button", { name: "For sales" });
  const other = page.getByRole("button", { name: "For founders" });
  const table = page.getByRole("table", { name: /Deals/ });
  await card.click();
  await expect(card).toHaveAttribute("aria-expanded", "true");
  await expect(table).toBeVisible();
  await expect(other).toBeHidden();
  // The card ends up over the table's top-left corner.
  await expect
    .poll(async () => {
      const [over, under] = [
        await card.boundingBox(),
        await table.boundingBox(),
      ];
      return (
        over &&
        under &&
        over.x < under.x &&
        under.x < over.x + over.width &&
        over.y < under.y &&
        under.y < over.y + over.height
      );
    })
    .toBe(true);
  await page.getByRole("tab", { name: /Contacts/ }).click();
  await expect(page.getByRole("table", { name: "Contacts" })).toBeVisible();
  await expect(table).toBeHidden();
  await card.click();
  await expect(page.getByRole("tab")).toHaveCount(0);
  await expect(other).toBeVisible();
});

test("updates the schema and live sidebar from an exact plan", async ({
  page,
}, testInfo) => {
  let proposedSchema: unknown;
  await page.route("**/api/schema/plan", async (route) => {
    const request = route.request().postDataJSON();
    proposedSchema = request.schema;
    await route.fulfill({
      json: {
        plan: {
          id: "b641d9ce-85bd-47d9-93d4-cd1be996de66",
          baseFingerprint: "e2e",
          proposedSchema,
          steps: ["Add entity entity4", "Add attribute entity4.field"],
          destructive: false,
          renames: [],
          expiresAt: Date.now() + 600_000,
        },
      },
    });
  });
  await page.route("**/api/schema/apply", (route) =>
    route.fulfill({ json: { schema: proposedSchema } }),
  );

  await page.goto("/e2e-test?view=schema");
  await page.getByRole("button", { name: "Add entity" }).click();
  await page.getByRole("button", { name: "Preview changes" }).click();
  await expect(page.getByText("Add entity entity4")).toBeVisible();
  await page.getByRole("button", { name: "Apply changes" }).click();

  if (testInfo.project.name === "mobile") {
    await page.getByRole("button", { name: "Open navigation" }).click();
  }
  await expect(page.getByRole("link", { name: "entity4" })).toBeVisible();
});

test("creates, updates, filters, and deletes a schema-derived record", async ({
  page,
}) => {
  await page.goto("/e2e-test?view=entity&entity=tasks");
  await expect(page.getByText("No tasks yet")).toBeVisible();

  await page.getByRole("button", { name: "New record" }).first().click();
  await page.getByLabel("title*").fill("Durable ideas");
  await page.getByLabel("details").fill("First draft");
  await page.getByRole("button", { name: "Save record" }).click();
  await expect(page.getByRole("cell", { name: "Durable ideas" })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "tags" })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "note" })).toBeVisible();

  await page.getByRole("button", { name: /Edit / }).click();
  await page.getByLabel("details").fill("Revised draft");
  await page.getByRole("button", { name: "Save record" }).click();
  await expect(page.getByRole("cell", { name: "Revised draft" })).toBeVisible();

  await page.getByLabel("Filter records").fill("todo");
  await expect(page.getByRole("cell", { name: "Durable ideas" })).toBeVisible();
  await page.getByRole("button", { name: /Delete / }).click();
  await page.getByRole("button", { name: "Delete record" }).click();
  await expect(page.getByText("No tasks yet")).toBeVisible();
});

test("keeps typing in a schema name field", async ({ page }) => {
  await page.goto("/e2e-test?view=schema");
  const field = page.getByLabel("Field name").first();
  await field.click();
  await field.press("End");
  await page.keyboard.type("Text");
  await expect(field).toHaveValue("titleText");
  await expect(field).toBeFocused();
});

test("edits a record and its relations from its row", async ({ page }) => {
  await page.goto("/e2e-test?view=entity&entity=tasks&relations=1");
  await page.getByRole("cell", { name: "Linked task" }).click();
  await expect(page.getByRole("heading", { name: "Edit Task" })).toBeVisible();
  const note = page.getByRole("combobox", { name: "note" });
  await expect(note).toHaveText("Linked note");
  await note.click();
  await page.getByRole("option", { name: "None" }).click();
  await expect(note).toHaveText("None");
  // The fixture leaves these out, but the schema requires them.
  for (const field of ["createdAt", "updatedAt"])
    await page.getByLabel(field).fill("2026-01-02T09:00");
  await page.getByRole("button", { name: "Save record" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("deep-links relationships and highlights the target row", async ({
  page,
}) => {
  const noteId = "11111111-1111-4111-8111-111111111111";
  await page.goto("/e2e-test?view=entity&entity=tasks&relations=1");

  await expect(page.getByRole("link", { name: "Linked note" })).toHaveAttribute(
    "href",
    `/entities/notes#record-${noteId}`,
  );

  await page.goto(
    `/e2e-test?view=entity&entity=notes&relations=1#record-${noteId}`,
  );
  const target = page.locator(`#record-${noteId}`);
  await expect(target).toBeVisible();
  await expect(target).toHaveAttribute("data-highlighted", "true");
  expect(
    await target.evaluate((element) => getComputedStyle(element).boxShadow),
  ).not.toBe("none");
  await expect(page.getByText("Viewing linked record")).toBeVisible();
  await expect(page.getByRole("link", { name: "Show all" })).toHaveAttribute(
    "href",
    "/entities/notes",
  );
});

test("respects reduced motion and renders API errors", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/e2e-test?view=entity&entity=notes&error=1");
  await expect(page.getByText("Workspace unavailable.")).toBeVisible();
  const durationMs = await page
    .getByRole("button", { name: "New record" })
    .first()
    .evaluate((element) => {
      const duration = getComputedStyle(element).transitionDuration;
      return Number.parseFloat(duration) * (duration.endsWith("ms") ? 1 : 1000);
    });
  expect(durationMs).toBeLessThan(0.1);
});

test("shows who is asking for access and where approval sends the code", async ({
  page,
}) => {
  const response = await page.goto("/e2e-test?view=consent&redirect=web");
  expect(response?.headers()["content-security-policy"]).toBe(
    "frame-ancestors 'none'",
  );
  await expect(
    page.getByText("Signed in as test@superpaper.dev"),
  ).toBeVisible();
  await expect(page.getByText("Claude", { exact: true })).toBeVisible();
  await expect(page.getByText("claude.ai", { exact: true })).toBeVisible();
  await expect(
    page.getByText("Only continue if you started connecting from claude.ai."),
  ).toBeVisible();

  await page.goto("/e2e-test?view=consent&redirect=loopback");
  await expect(
    page.getByText("Allowing access returns you to an app on this computer"),
  ).toBeVisible();
  await expect(page.getByText("localhost:33418")).toBeVisible();
  await expect(page.getByText(/Only continue if/)).toHaveCount(0);

  await page.goto("/e2e-test?view=consent&redirect=app");
  await expect(
    page.getByText("An app that did not give its name wants to:"),
  ).toBeVisible();
  await expect(page.getByText("cursor://")).toBeVisible();
});

test("deletes the account only after the email address is typed", async ({
  page,
}) => {
  let deleteBody: unknown;
  await page.route("**/api/api-keys", (route) =>
    route.fulfill({ json: { apiKeys: [] } }),
  );
  await page.route("**/api/account", async (route) => {
    deleteBody = route.request().postDataJSON();
    await route.fulfill({ json: { deleted: true } });
  });

  await page.goto("/e2e-test?view=settings");
  await page.getByRole("button", { name: "Delete account…" }).click();
  const confirm = page.getByRole("button", {
    name: "Delete account",
    exact: true,
  });
  await expect(confirm).toBeDisabled();
  const field = page.getByLabel("Type test@superpaper.dev to confirm");
  await field.fill("someone@else.dev");
  await expect(confirm).toBeDisabled();
  await field.fill("Test@Superpaper.dev ");
  await confirm.click();

  await expect(page.getByText("Your account has been deleted.")).toBeVisible();
  expect(deleteBody).toEqual({ confirm: "Test@Superpaper.dev" });
});
