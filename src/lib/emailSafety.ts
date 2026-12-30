/**
 * Server-side outbound email safety guard.
 *
 * Preview deployments and explicitly marked staging environments may send only
 * to explicitly allowlisted QA recipients. Production behavior is unchanged.
 */
const EMAIL_PATTERN = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;
const DOMAIN_PATTERN = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

function isRestrictedEmailEnvironment(): boolean {
  return (
    process.env.PHOENIX_ENV?.trim().toLowerCase() === "staging" ||
    process.env.VERCEL_ENV?.trim().toLowerCase() === "preview"
  );
}

function parseAllowlist(raw: string | undefined, pattern: RegExp): string[] | null {
  if (raw === undefined || raw.trim() === "" || /[\r\n]/.test(raw)) return null;
  const values = raw.split(",").map((value) => value.trim().toLowerCase());
  if (values.some((value) => !value || value === "*" || !pattern.test(value))) return null;
  return [...new Set(values)];
}

/**
 * Returns true outside staging/Preview. In restricted environments it fails
 * closed unless at least one valid exact email or exact domain is configured.
 * Domain entries match only that domain, not its subdomains.
 */
export function isEmailRecipientAllowed(toEmail: string): boolean {
  if (!isRestrictedEmailEnvironment()) return true;
  if (typeof toEmail !== "string" || /[\r\n,;<>\s]/.test(toEmail)) return false;

  const recipient = toEmail.trim().toLowerCase();
  if (!EMAIL_PATTERN.test(recipient)) return false;

  const rawEmails = process.env.PHOENIX_STAGING_EMAIL_ALLOWLIST;
  const rawDomains = process.env.PHOENIX_STAGING_EMAIL_DOMAIN_ALLOWLIST;
  const emails = rawEmails === undefined ? [] : parseAllowlist(rawEmails, EMAIL_PATTERN);
  const domains = rawDomains === undefined ? [] : parseAllowlist(rawDomains, DOMAIN_PATTERN);

  // Any supplied but malformed allowlist invalidates the configuration.
  if ((rawEmails !== undefined && emails === null) || (rawDomains !== undefined && domains === null)) {
    return false;
  }
  const exactEmails = emails ?? [];
  const exactDomains = domains ?? [];
  if (exactEmails.length === 0 && exactDomains.length === 0) return false;

  const domain = recipient.slice(recipient.lastIndexOf("@") + 1);
  return exactEmails.includes(recipient) || exactDomains.includes(domain);
}
