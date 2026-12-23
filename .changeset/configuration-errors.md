---
"payload-auth-plugin": minor
---

The plugin now stops at startup, with a message that says how to fix it, when sign-in could not work: an admin plugin whose users collection has no `auth` or sets `disableLocalStrategy`, a users collection with no place to store sessions, or a plugin name that matches a collection slug. Frontend setups without `auth` keep working. Users collections without a `name` field now use `email` as their admin title.
