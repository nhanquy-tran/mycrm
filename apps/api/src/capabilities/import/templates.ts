import type { ImportObject, Template } from "./mapping";

const PIPEDRIVE: Record<ImportObject, Record<string, string>> = {
  contacts: {
    "person - name": "name",
    "person - first name": "first_name",
    "person - last name": "last_name",
    "person - email - work": "email",
    "person - phone - work": "phone",
    "person - job title": "title",
    "person - organization": "company_name",
  },
  companies: {
    "organization - name": "name",
  },
  deals: {
    "deal - title": "name",
    "deal - value": "amount",
    "deal - stage": "stage_name",
    "deal - organization": "company_name",
    "deal - contact person": "contact_name",
  },
};

const HUBSPOT: Record<ImportObject, Record<string, string>> = {
  contacts: {
    "first name": "first_name",
    "last name": "last_name",
    email: "email",
    "phone number": "phone",
    "job title": "title",
    "company name": "company_name",
  },
  companies: {
    name: "name",
    "company domain name": "domain",
    "domain name": "domain",
  },
  deals: {
    "deal name": "name",
    amount: "amount",
    "deal stage": "stage_name",
    "associated company": "company_name",
    "associated contact": "contact_name",
  },
};

const OBJECTS: ImportObject[] = ["contacts", "companies", "deals"];

export function pipedriveTemplate(object: ImportObject): Template {
  return { source: "pipedrive", object, columns: { ...PIPEDRIVE[object] } };
}

export function hubspotTemplate(object: ImportObject): Template {
  return { source: "hubspot", object, columns: { ...HUBSPOT[object] } };
}

export function detectTemplate(header: string[]): Template | null {
  const cells = header.map((cell) => cell.trim().toLowerCase());
  const candidates = OBJECTS.flatMap((object) => [pipedriveTemplate(object), hubspotTemplate(object)]);
  let best: Template | null = null;
  let bestScore = 0;
  let tied = false;
  for (const template of candidates) {
    const score = cells.filter((cell) => Object.hasOwn(template.columns, cell)).length;
    if (score > bestScore) {
      best = template;
      bestScore = score;
      tied = false;
    } else if (score === bestScore && score > 0) {
      tied = true;
    }
  }
  return bestScore >= 2 && !tied ? best : null;
}
