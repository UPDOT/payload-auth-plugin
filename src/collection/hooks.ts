import type { CollectionBeforeDeleteHook } from "payload"

/**
 * Deletes a user's linked accounts together with the user.
 *
 * Use it in `beforeDelete`: SQL databases refuse to delete a user who still has
 * accounts. It also works in `afterDelete`, but only on MongoDB.
 */
export const deleteLinkedAccounts =
  (accountsSlug: string): CollectionBeforeDeleteHook =>
  async ({ id, req }) => {
    await req.payload.delete({
      collection: accountsSlug,
      where: { user: { equals: id } },
      req,
    })
  }
