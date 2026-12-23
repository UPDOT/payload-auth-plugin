---
"payload-auth-plugin": patch
---

Users with linked accounts can now be deleted on PostgreSQL and SQLite. Move `deleteLinkedAccounts` from `afterDelete` to `beforeDelete` on your users collection.
