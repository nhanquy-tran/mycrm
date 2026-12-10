import { expect, test } from "./support/fixtures";

test.describe("signed-in shell", () => {
  test("WSP-30 a visitor without a session is sent to sign-in", async ({ page }) => {
    await page.goto("/contacts");
    await expect(page).toHaveURL(/\/sign-in$/);
    await expect(page.getByRole("link", { name: "Sign in with Google" })).toBeVisible();
  });

  test("WSP-23 WSP-33 the header shows the workspace, the person and the role", async ({ page, workspace }) => {
    await page.goto("/");
    const header = page.getByRole("banner");
    await expect(header.getByText(workspace.workspaceName, { exact: true })).toBeVisible();
    await expect(header.getByText(`${workspace.user.displayName} · Admin`)).toBeVisible();
    await expect(header.getByRole("link", { name: "Audit log" })).toBeVisible();
  });

  test("WSP-34 WSP-26 signing out revokes the session and leaves the shell", async ({ page, workspace, db }) => {
    await page.goto("/contacts");
    await expect(page.getByRole("heading", { name: "Contacts" })).toBeVisible();

    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/sign-in$/);

    const sessions = await db.query<{ revoked: boolean }>(
      "select revoked_at is not null as revoked from sessions where workspace_id = $1 and user_id = $2",
      [workspace.workspaceId, workspace.user.userId],
    );
    expect(sessions.rows).toEqual([{ revoked: true }]);

    await page.goto("/contacts");
    await expect(page).toHaveURL(/\/sign-in$/);
  });
});
