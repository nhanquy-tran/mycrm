import { expect, test } from "./support/fixtures";
import { seedContact, seedDeal, seedStages } from "./support/seed";

test.use({ role: "viewer" });

test("REC-14 REC-42 DEC-46 WSP-50 a viewer reads records but has no way to change them", async ({ page, workspace, db }) => {
  const first = `Lin${workspace.tag}`;
  const contactId = await seedContact(db, workspace.workspaceId, { firstName: first, lastName: "Viewer" });
  const stages = await seedStages(db, workspace.workspaceId, ["Lead"]);
  const deal = `Initech audit ${workspace.tag}`;
  await seedDeal(db, workspace.workspaceId, { name: deal, stageId: stages.Lead ?? null });

  await page.goto("/contacts");
  const header = page.getByRole("banner");
  await expect(header.getByText(`${workspace.user.displayName} · Viewer`)).toBeVisible();
  await expect(header.getByRole("link", { name: /^Inbox/ })).toHaveCount(0);
  await expect(header.getByRole("link", { name: "Import" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: `${first} Viewer` })).toBeVisible();
  await expect(page.getByRole("link", { name: "New contact" })).toHaveCount(0);

  await page.getByRole("link", { name: `${first} Viewer` }).click();
  await expect(page.getByRole("heading", { name: `${first} Viewer` })).toBeVisible();
  await expect(page.getByRole("link", { name: "Edit", exact: true })).toHaveCount(0);

  await page.goto(`/contacts/${contactId}/edit`);
  await expect(page.getByText("Only members can create or edit contacts.")).toBeVisible();

  await page.goto("/pipeline");
  await expect(page.getByRole("link", { name: deal })).toBeVisible();
  await expect(page.getByLabel(`Move to (${deal})`)).toHaveCount(0);

  const refused = await page.request.post("/api/contacts", { data: { firstName: "Mallory" } });
  expect(refused.status()).toBe(403);
  const contacts = await db.query<{ first_name: string }>("select first_name from contacts where workspace_id = $1", [
    workspace.workspaceId,
  ]);
  expect(contacts.rows).toEqual([{ first_name: first }]);
});
