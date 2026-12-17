/**
 * Safely strips HTML/XML tags and normalizes whitespace for audit log values
 * so raw markup (e.g. Frappe Activity Log HTML snippets) never renders literally.
 */
export function stripHtml(input: string): string {
  return input
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
}

export function formatAuditValue(val: unknown, maxLen = 48): string {
  if (val === null || val === undefined || val === "") return "—";
  const raw = typeof val === "string" ? val : JSON.stringify(val);
  const clean = stripHtml(raw);
  if (!clean) return "—";
  return clean.length > maxLen ? `${clean.slice(0, maxLen)}…` : clean;
}
