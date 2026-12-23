---
"payload-auth-plugin": minor
---

The plugin no longer adds an `apiKeys` collection, which it never used. If your app uses it, add the collection to your own Payload config before upgrading so that a migration does not drop its data.
