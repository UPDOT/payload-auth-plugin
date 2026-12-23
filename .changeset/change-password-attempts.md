---
"payload-auth-plugin": patch
---

Limit wrong guesses when changing a password. Before, someone with a stolen session could try the current password as often as they liked. Wrong tries now count towards the same limit as sign-in (`auth.maxLoginAttempts` and `auth.lockTime`), so they can also lock sign-in for that user until the lock ends. Users collections without Payload `auth`, or with `maxLoginAttempts: 0`, still have no limit.
