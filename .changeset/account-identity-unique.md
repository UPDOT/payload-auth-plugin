---
"payload-auth-plugin": minor
---

The database now refuses a second account for the same provider login, through a unique index on `issuerName` and `sub`. SQL projects need a migration. Remove any duplicate rows in your accounts collection before creating the index.
