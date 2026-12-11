import { expect, test } from "./support/fixtures";
import { seedContact } from "./support/seed";

test("CUS-13 CUS-15 CUS-16 CUS-18 an admin adds a custom field and sets it on a contact", async ({ page, workspace, db }) => {
  const first = `Mae${workspace.tag}`;
  const contactId = await seedContact(db, workspace.workspaceId, { firstName: first, lastName: "Jemison" });

  await page.goto("/contacts");
  await page.getByRole("banner").getByRole("link", { name: "Fields" }).click();
  await expect(page.getByRole("heading", { name: "Custom fields" })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Contacts" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByText("No fields yet.")).toBeVisible();

  await page.getByLabel("Label").fill("Lead source");
  await expect(page.getByLabel("Key")).toHaveValue("lead_source");
  await page.getByLabel("Type").selectOption("text");
  await page.getByRole("button", { name: "Add field" }).click();
  await expect(page.getByRole("row").filter({ hasText: "lead_source" })).toContainText("Lead source");

  await page.goto(`/contacts/${contactId}`);
  const panel = page.getByRole("region", { name: "Custom fields" });
  await expect(panel.getByRole("term")).toHaveText("Lead source");
  await panel.getByRole("button", { name: "Edit Lead source" }).click();
  await panel.getByLabel("Lead source").fill("Trade show");
  await panel.getByRole("button", { name: "Save" }).click();
  await expect(panel.getByRole("definition")).toContainText("Trade show");

  await page.reload();
  await expect(page.getByRole("region", { name: "Custom fields" }).getByRole("definition")).toContainText("Trade show");

  const stored = await db.query<{ key: string; value: string; updated_by: string }>(
    `select d.key, v.value, v.updated_by from custom_field_values v
     join custom_field_definitions d on d.id = v.definition_id
     where v.workspace_id = $1 and v.record_id = $2`,
    [workspace.workspaceId, contactId],
  );
  expect(stored.rows).toEqual([{ key: "lead_source", value: "Trade show", updated_by: workspace.user.userId }]);
});
