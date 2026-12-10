import type { Page } from "@playwright/test";
import { expect, test } from "./support/fixtures";
import { seedStages } from "./support/seed";

test.use({ role: "member" });

const column = (page: Page, stage: string) =>
  page.locator(".board-column").filter({ has: page.getByRole("heading", { name: stage, exact: true }) });

test("REC-13 REC-31 REC-32 REC-40 REC-41 a member creates a company and a deal and moves it through the pipeline", async ({
  page,
  workspace,
  db,
}) => {
  const stages = await seedStages(db, workspace.workspaceId, ["Lead", "Proposal", "Won"]);
  const company = `Acme ${workspace.tag}`;
  const deal = `Acme renewal ${workspace.tag}`;

  await page.goto("/companies");
  await page.getByRole("link", { name: "New company" }).click();
  await page.getByLabel("Name").fill(company);
  await page.getByLabel("Domain").fill(`acme-${workspace.tag}.example`);
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("heading", { name: company })).toBeVisible();

  await page.goto("/deals");
  await page.getByRole("link", { name: "New deal" }).click();
  await page.getByLabel("Name").fill(deal);
  await page.getByLabel("Amount").fill("5000");
  await page.getByLabel("Stage").selectOption({ label: "Lead" });
  await page.getByLabel("Company").selectOption({ label: company });
  await page.getByRole("button", { name: "Save" }).click();

  await expect(page.getByRole("heading", { name: deal })).toBeVisible();
  await expect(page.getByRole("definition").filter({ hasText: "Lead" })).toBeVisible();
  await expect(page.getByRole("definition").filter({ hasText: company })).toBeVisible();

  await page.goto("/pipeline");
  await expect(column(page, "Lead").getByRole("link", { name: deal })).toBeVisible();
  await expect(column(page, "Lead")).toContainText(company);

  await page.getByLabel(`Move to (${deal})`).selectOption({ label: "Proposal" });
  await expect(column(page, "Proposal").getByRole("link", { name: deal })).toBeVisible();
  await expect(column(page, "Lead").getByRole("link", { name: deal })).toHaveCount(0);

  await expect
    .poll(async () => {
      const r = await db.query<{ stage_id: string }>("select stage_id from deals where workspace_id = $1 and name = $2", [
        workspace.workspaceId,
        deal,
      ]);
      return r.rows[0]?.stage_id;
    })
    .toBe(stages.Proposal);

  await page.reload();
  await expect(column(page, "Proposal").getByRole("link", { name: deal })).toBeVisible();

  const row = await db.query<{ amount: string; company: string }>(
    `select d.amount::text as amount, c.name as company from deals d join companies c on c.id = d.company_id
     where d.workspace_id = $1 and d.name = $2`,
    [workspace.workspaceId, deal],
  );
  expect(row.rows).toEqual([{ amount: "5000.00", company }]);
});
