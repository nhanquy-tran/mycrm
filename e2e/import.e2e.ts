import { expect, test } from "./support/fixtures";

test("IMP-49 IMP-50 IMP-51 IMP-53 IMP-55 IMP-26 IMP-38 an admin imports contacts from a CSV, applies them and undoes the import", async ({
  page,
  workspace,
  db,
}) => {
  const t = workspace.tag;
  const csv = [
    "First name,Last name,Email",
    `Grace,Hopper,grace-${t}@example.test`,
    `Alan,Turing,alan-${t}@example.test`,
    `Katherine,Johnson,katherine-${t}@example.test`,
    "",
  ].join("\r\n");
  const countContacts = async () =>
    (await db.query<{ n: number }>("select count(*)::int as n from contacts where workspace_id = $1", [workspace.workspaceId])).rows[0]
      ?.n;

  await page.goto("/settings/import");
  await expect(page.getByRole("heading", { name: "Import" })).toBeVisible();
  await page.getByLabel("CSV file").setInputFiles({ name: "contacts.csv", mimeType: "text/csv", buffer: Buffer.from(csv, "utf8") });
  await page.getByLabel("Object").selectOption({ label: "Contacts" });
  await page.getByLabel("Template").selectOption({ label: "Custom mapping" });
  await page.getByLabel("Target for First name").selectOption("first_name");
  await page.getByLabel("Target for Last name").selectOption("last_name");
  await page.getByLabel("Target for Email").selectOption("email");

  await page.getByRole("button", { name: "Preview import" }).click();
  await expect(page.getByRole("heading", { name: "Preview" })).toBeVisible();
  await expect(page.getByText("Rows: 3")).toBeVisible();
  await expect(page.getByText("Create: 3")).toBeVisible();
  await expect(page.getByText("Errors: 0")).toBeVisible();
  await expect(page.getByRole("cell", { name: `email: grace-${t}@example.test` })).toBeVisible();
  expect(await countContacts()).toBe(0);

  await page.getByRole("button", { name: "Apply import" }).click();
  await expect(page.getByRole("heading", { name: "Result" })).toBeVisible();
  await expect(page.getByText("Status: committed")).toBeVisible();
  await expect(page.getByText("Applied: 3")).toBeVisible();

  const imported = await db.query<{ first_name: string; last_name: string; email: string }>(
    "select first_name, last_name, email from contacts where workspace_id = $1 order by first_name",
    [workspace.workspaceId],
  );
  expect(imported.rows).toEqual([
    { first_name: "Alan", last_name: "Turing", email: `alan-${t}@example.test` },
    { first_name: "Grace", last_name: "Hopper", email: `grace-${t}@example.test` },
    { first_name: "Katherine", last_name: "Johnson", email: `katherine-${t}@example.test` },
  ]);

  await page.getByRole("button", { name: "Undo import" }).click();
  const dialog = page.getByRole("dialog", { name: "Undo import" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Confirm undo" }).click();
  await expect(page.getByRole("heading", { name: "Import undone" })).toBeVisible();
  await expect(page.getByText("Deleted: 3")).toBeVisible();
  expect(await countContacts()).toBe(0);

  await page.goto("/contacts");
  await expect(page.getByText("No contacts yet.")).toBeVisible();
});
