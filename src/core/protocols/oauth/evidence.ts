const OAUTH2_EVIDENCE_FIELDS: Readonly<Record<string, string>> = {
  discord: "verified",
  auth0: "email_verified",
  jumpcloud: "email_verified",
  twitch: "email_verified",
}

function normalizedEmail(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined
  }
  const normalized = value.trim().toLowerCase()
  return normalized.length > 0 ? normalized : undefined
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/**
 * Returns whether the raw provider response carries verified email evidence
 * for the same address that was accepted.
 */
export function verified(id: string, raw: unknown, email: unknown): boolean {
  const field = OAUTH2_EVIDENCE_FIELDS[id]
  if (!field || !isRecord(raw)) {
    return false
  }
  if (raw[field] !== true) {
    return false
  }
  const rawEmail = normalizedEmail(raw.email)
  const targetEmail = normalizedEmail(email)
  return rawEmail !== undefined && rawEmail === targetEmail
}

/**
 * Evaluates OIDC evidence from the validated ID token and the subject-matched
 * UserInfo response. Synthetic addresses and conflicting evidence are rejected.
 */
export function verifiedOIDC(
  claims: unknown,
  userInfo: unknown,
  email: unknown,
  synthetic: boolean,
): boolean {
  if (synthetic || !isRecord(claims) || !isRecord(userInfo)) {
    return false
  }
  const targetEmail = normalizedEmail(email)
  if (targetEmail === undefined) {
    return false
  }
  const claimsEmail = normalizedEmail(claims.email)
  const userInfoEmail = normalizedEmail(userInfo.email)
  if (
    claimsEmail !== undefined &&
    userInfoEmail !== undefined &&
    claimsEmail !== userInfoEmail
  ) {
    return false
  }
  const claimsFlag = claims.email_verified
  const userInfoFlag = userInfo.email_verified
  const userInfoVerified = userInfoEmail === targetEmail && userInfoFlag === true
  const claimsVerified = claimsEmail === targetEmail && claimsFlag === true
  if (!userInfoVerified && !claimsVerified) {
    return false
  }
  if (
    userInfoVerified &&
    claims.email_verified !== undefined &&
    claimsFlag !== true
  ) {
    return false
  }
  if (
    claimsVerified &&
    userInfo.email_verified !== undefined &&
    userInfoFlag !== true
  ) {
    return false
  }
  return true
}
