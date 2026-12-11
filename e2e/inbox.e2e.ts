import { expect, test } from "./support/fixtures";
import { seedDeal, seedStageMoveProposal, seedStages } from "./support/seed";

test("DEC-41 DEC-32 DEC-47 REC-95 WSP-90 an admin approves a proposal with evidence, the deal moves and the audit log shows it", async ({
  page,
  workspace,
  db,
}) => {
  const stages = await seedStages(db, workspace.workspaceId, ["Lead", "Proposal"]);
  const lead = stages.Lead ?? "";
  const proposalStage = stages.Proposal ?? "";
  const deal = `Globex expansion ${workspace.tag}`;
  const dealId = await seedDeal(db, workspace.workspaceId, { name: deal, stageId: lead });
  const summary = `Move ${deal} to Proposal`;
  const quote = "Please send the proposal, we are ready to move ahead next week.";
  const proposalId = await seedStageMoveProposal(db, workspace.workspaceId, {
    dealId,
    fromStageId: lead,
    toStageId: proposalStage,
    summary,
    quote,
  });

  await page.goto("/inbox");
  await expect(page.getByRole("banner").getByRole("link", { name: "Inbox (1)" })).toBeVisible();
  await expect(page.getByText(summary)).toBeVisible();
  await expect(page.getByText(quote)).toBeVisible();

  await page.getByRole("checkbox", { name: `Select ${summary}` }).check();
  await page.getByRole("button", { name: "Approve selected" }).click();
  await expect(page.getByText("Nothing waiting for you.")).toBeVisible();
  await expect(page.getByRole("banner").getByRole("link", { name: "Inbox", exact: true })).toBeVisible();

  const decided = await db.query<{ status: string; decided_by: string }>("select status, decided_by from proposals where id = $1", [
    proposalId,
  ]);
  expect(decided.rows).toEqual([{ status: "done", decided_by: workspace.user.userId }]);
  const moved = await db.query<{ stage_id: string }>("select stage_id from deals where id = $1", [dealId]);
  expect(moved.rows[0]?.stage_id).toBe(proposalStage);

  await page.goto(`/deals/${dealId}`);
  await expect(page.getByRole("heading", { name: deal })).toBeVisible();
  await expect(page.getByRole("definition").filter({ hasText: "Proposal" })).toBeVisible();

  await page.goto("/audit");
  await page.getByLabel("Actor kind").selectOption({ label: "Person" });
  const event = page.getByRole("row").filter({ hasText: dealId });
  await expect(event).toHaveCount(1);
  await expect(event).toContainText(workspace.user.displayName);
  await expect(event).toContainText("update");
  await expect(event).toContainText("deals");
  await expect(event).toContainText("stage_id");
});
