/**
 * A salary as typed ("$100", ".5", "12.", "1,000") in the plain form the account database accepts
 * (lib/business.ts: digits, at most 6 decimals, no symbols), or undefined when it is not a salary
 * (red audit R2-A08: device-saved members with "$100" or ".5" failed to copy on every visit). Pure,
 * unit tested in lib/team-salary.test.ts. A comma is accepted only as a thousands separator.
 */
export function normalizeSalary(text: string): string | undefined {
  if (typeof text !== "string") return undefined;
  let t = text.trim().replace(/^\$\s*/, "").trim();
  if (t.includes(",")) {
    if (!/^\d{1,3}(,\d{3})+(\.\d*)?$/.test(t)) return undefined;
    t = t.replace(/,/g, "");
  }
  if (!/^(\d+\.?\d*|\.\d+)$/.test(t)) return undefined;
  const [whole = "", frac = ""] = t.split(".");
  if (frac.length > 6 || whole.replace(/^0+/, "").length > 9) return undefined;
  const w = BigInt(whole || "0").toString();
  const f = frac.replace(/0+$/, "");
  return f ? `${w}.${f}` : w;
}
