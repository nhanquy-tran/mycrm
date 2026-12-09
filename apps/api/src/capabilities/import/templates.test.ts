import { describe, expect, it } from "vitest";
import { buildMapping, type ImportObject, type Template } from "./mapping";
import { detectTemplate, hubspotTemplate, pipedriveTemplate } from "./templates";

function targets(header: string[], template: Template): string[] {
  const result = buildMapping(header, { template });
  if (!result.ok) throw new Error(`mapping refused: ${result.code}`);
  return header.map((_, i) => result.mapping.columns[i] ?? "");
}

describe("import templates", () => {
  it("IMP-05 a Pipedrive people, organization and deals header", () => {
    expect(targets(["Person - Name", "Person - Email - Work", "Person - Phone - Work", "Person - Organization"], pipedriveTemplate("contacts"))).toEqual([
      "name",
      "email",
      "phone",
      "company_name",
    ]);
    expect(targets(["Organization - Name"], pipedriveTemplate("companies"))).toEqual(["name"]);
    expect(targets([" deal - title", "DEAL - VALUE", "Deal - Stage", "Deal - Organization"], pipedriveTemplate("deals"))).toEqual([
      "name",
      "amount",
      "stage_name",
      "company_name",
    ]);
  });

  it("IMP-06 a HubSpot contacts, companies and deals header", () => {
    expect(targets(["First Name", "Last Name", "Email", "Phone Number", "Job Title", "Company Name"], hubspotTemplate("contacts"))).toEqual([
      "first_name",
      "last_name",
      "email",
      "phone",
      "title",
      "company_name",
    ]);
    expect(targets(["Name", "Company Domain Name"], hubspotTemplate("companies"))).toEqual(["name", "domain"]);
    expect(targets(["Deal Name", "Amount", "Deal Stage", "Associated Company"], hubspotTemplate("deals"))).toEqual([
      "name",
      "amount",
      "stage_name",
      "company_name",
    ]);
  });

  it("IMP-07 best match, too few matches and a tie", () => {
    const deals = detectTemplate(["Deal - Title", "Deal - Value", "Deal - Stage"]);
    expect(deals).toMatchObject({ source: "pipedrive", object: "deals" satisfies ImportObject });

    expect(detectTemplate(["Email", "Foo"])).toBeNull();
    // two Pipedrive contacts columns and two HubSpot contacts columns
    expect(detectTemplate(["Person - Name", "Person - Email - Work", "First Name", "Email"])).toBeNull();
  });
});
