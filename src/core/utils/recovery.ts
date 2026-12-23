import { createHmac, randomBytes } from "node:crypto"
import type { PayloadRequest, Where } from "payload"

export const RECOVERY_KIND = "PASSWORD_RESTORE_V2"
export const RECOVERY_TTL_SECONDS = 900
export const RECOVERY_COOLDOWN_SECONDS = 60

export const generateRecoveryCode = (): string =>
  randomBytes(32).toString("base64url")

export const isCanonicalRecoveryCode = (code: unknown): code is string =>
  typeof code === "string" &&
  /^[A-Za-z0-9_-]{43}$/.test(code) &&
  Buffer.from(code, "base64url").toString("base64url") === code

export const digest = (secret: string, slug: string, code: string): string =>
  createHmac("sha256", secret)
    .update(JSON.stringify(["restore-v2", slug, code]))
    .digest("base64url")

export const replace = async (
  req: PayloadRequest,
  slug: string,
  where: Where,
  data: Record<string, unknown>,
): Promise<Record<string, unknown> | null> => {
  const result = await req.payload.db.updateOne({
    collection: slug,
    req,
    where,
    data,
    returning: true,
    options: { atomic: true },
  })
  return (result as Record<string, unknown> | null) ?? null
}
