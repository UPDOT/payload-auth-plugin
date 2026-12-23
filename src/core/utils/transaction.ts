import {
  commitTransaction,
  initTransaction,
  killTransaction,
  type PayloadRequest,
} from "payload"

/**
 * Runs DB work inside a Payload transaction owned by this call.
 *
 * When the request already has a transaction (or the adapter has no
 * transactions), this does not commit or roll back; ownership stays with the
 * outer caller or the adapter.
 */
export async function runInTransaction<T>(
  request: PayloadRequest,
  operation: () => Promise<T>,
): Promise<T> {
  const ownsTransaction = await initTransaction(request)
  try {
    const result = await operation()
    if (ownsTransaction) {
      await commitTransaction(request)
    }
    return result
  } catch (error) {
    if (ownsTransaction) {
      await killTransaction(request)
    }
    throw error
  }
}
