import { expect, test } from "./support/fixtures";

test.use({ role: "member" });

test("REC-11 REC-12 EVD-72 EVD-35 EVD-36 a member creates a contact, edits it and reads the value history", async ({
  page,
  workspace,
  db,
}) => {
  const first = `Ada${workspace.tag}`;
  const oldEmail = `ada-${workspace.tag}@example.test`;
  const newEmail = `ada.lovelace-${workspace.tag}@example.test`;

  await page.goto("/contacts");
  await expect(page.getByText("No contacts yet.")).toBeVisible();
  await page.getByRole("link", { name: "New contact" }).click();

  await page.getByLabel("First name").fill(first);
  await page.getByLabel("Last name").fill("Lovelace");
  await page.getByLabel("Email").fill(oldEmail);
  await page.getByRole("button", { name: "Save" }).click();

  await expect(page.getByRole("heading", { name: `${first} Lovelace` })).toBeVisible();
  await expect(page.getByText(oldEmail)).toBeVisible();

  await page.getByRole("link", { name: "Edit", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Edit contact" })).toBeVisible();
  await expect(page.getByLabel("Email")).toHaveValue(oldEmail);
  await page.getByLabel("Email").fill(newEmail);
  await page.getByLabel("Title").fill("Analyst");
  await page.getByRole("button", { name: "Save" }).click();

  await expect(page.getByRole("heading", { name: `${first} Lovelace` })).toBeVisible();
  const emailValue = page.getByRole("definition").filter({ hasText: newEmail });
  await expect(emailValue).toBeVisible();
  await expect(page.getByRole("definition").filter({ hasText: "Analyst" })).toBeVisible();

  await emailValue.getByRole("button", { name: "History" }).click();
  const history = emailValue.getByRole("table");
  await expect(history.getByRole("row")).toHaveCount(2);
  await expect(history.getByRole("row").nth(0)).toContainText(newEmail);
  await expect(history.getByRole("row").nth(1)).toContainText(oldEmail);
  await expect(history.getByText("Edited by a person")).toHaveCount(2);

  const contact = await db.query<{ id: string; email: string; title: string }>(
    "select id, email, title from contacts where workspace_id = $1",
    [workspace.workspaceId],
  );
  expect(contact.rows).toHaveLength(1);
  expect(contact.rows[0]).toMatchObject({ email: newEmail, title: "Analyst" });

  const edits = await db.query<{ value: string; edited_by: string }>(
    `select value, edited_by from person_edits
     where workspace_id = $1 and record_table = 'contacts' and record_id = $2 and field = 'email'
     order by created_at`,
    [workspace.workspaceId, contact.rows[0]?.id],
  );
  expect(edits.rows).toEqual([
    { value: oldEmail, edited_by: workspace.user.userId },
    { value: newEmail, edited_by: workspace.user.userId },
  ]);
});
