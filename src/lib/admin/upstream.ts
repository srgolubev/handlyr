/**
 * The status for "Thumbtack or the AI failed". Not 502: Cloudflare, in front of the site,
 * replaces such answers with its own page, and the owner never sees our explanation.
 */
export const UPSTREAM_FAILED = 424;
