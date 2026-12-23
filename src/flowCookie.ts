import { formatSlug } from "./core/utils/slug.js"

// Used by the browser client and the server. Keep this file free of
// server-only imports.
const PURPOSES = ["verifier", "state", "nonce", "scope"] as const

export type FlowCookiePurpose = (typeof PURPOSES)[number]

/**
 * Names the short-lived cookie of one sign-in, so that flows of different
 * plugins and providers cannot overwrite each other.
 */
export const flowCookieName = (
  instance: string,
  provider: string,
  purpose: FlowCookiePurpose,
): string => {
  // "." separates the parts, so escape it and anything unsafe in the ID.
  const id = provider.replace(
    /[^\w-]/g,
    (char) => `~${char.charCodeAt(0).toString(16)}~`,
  )
  return `__session-oauth.${formatSlug(instance)}.${id}.${purpose}`
}

export const flowCookieNames = (instance: string, provider: string) =>
  Object.fromEntries(
    PURPOSES.map((purpose) => [
      purpose,
      flowCookieName(instance, provider, purpose),
    ]),
  ) as Record<FlowCookiePurpose, string>
