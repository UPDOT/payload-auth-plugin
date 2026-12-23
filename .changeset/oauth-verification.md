---
"payload-auth-plugin": minor
---

`auth.verify` now applies to OAuth sign-ins. Users of providers that confirm the email address, such as Google, are verified at once. Users of other providers, such as GitHub, must click a link in one verification email first, so you need an email adapter. Existing GitHub users who are marked unverified get the email when they next sign in. An open session also ends when its user is marked unverified.
