---
"payload-auth-plugin": minor
---

Saving a session no longer rewrites the rest of the user record, so it cannot undo a change made at the same moment. The password attempt limit is now exact when several servers share a database.
