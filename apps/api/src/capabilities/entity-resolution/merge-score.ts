import { isFreeMailDomain } from "./index";

export type PairContact = {
  id: string;
  firstName: string;
  lastName: string | null;
  email: string | null;
  phone: string | null;
  companyId: string | null;
};
export type MergeReason = "same_email" | "same_name_same_company" | "same_name_same_domain" | "same_phone";
export type PairScore = { score: number; reason: MergeReason };

const emailKey = (c: PairContact): string => c.email?.trim().toLowerCase() ?? "";
const nameKey = (c: PairContact): string => `${c.firstName} ${c.lastName ?? ""}`.replace(/\s+/g, " ").trim().toLowerCase();
const phoneKey = (c: PairContact): string => (c.phone ?? "").replace(/\D/g, "");
const domainKey = (c: PairContact): string => {
  const e = emailKey(c);
  const at = e.indexOf("@");
  const domain = at < 0 ? "" : e.slice(at + 1);
  return domain === "" || isFreeMailDomain(domain) ? "" : domain;
};

export function scoreContactPair(a: PairContact, b: PairContact): PairScore | null {
  const email = emailKey(a);
  if (email !== "" && email === emailKey(b)) return { score: 95, reason: "same_email" };
  const name = nameKey(a);
  const sameName = name !== "" && name === nameKey(b);
  if (sameName && a.companyId !== null && a.companyId === b.companyId) return { score: 90, reason: "same_name_same_company" };
  const domain = domainKey(a);
  if (sameName && domain !== "" && domain === domainKey(b)) return { score: 80, reason: "same_name_same_domain" };
  const phone = phoneKey(a);
  if (phone.length >= 7 && phone === phoneKey(b)) return { score: 60, reason: "same_phone" };
  return null;
}
