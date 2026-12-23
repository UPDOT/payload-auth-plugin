---
"payload-auth-plugin": minor
---

The unused `verificationCode` field is no longer added to the users collection. The forgot-password email template still receives `{ verificationCode }`, and the name stays reserved during signup. SQL projects need a migration that drops the unused `verificationCode` column.
