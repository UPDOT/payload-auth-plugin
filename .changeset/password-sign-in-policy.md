---
"payload-auth-plugin": patch
---

Security: Password sign-in now follows the users collection's `maxLoginAttempts` and `lockTime` settings (Payload's defaults are 5 tries and 10 minutes when `auth` is on), and a locked account receives the same reply as a wrong password. Completing password recovery unlocks the account. When `auth.verify` is on, unverified users cannot sign in with a password and `allowAutoSignin` does not sign them in, so a working email adapter is required for verification email, and recovery does not verify the email address. OAuth sign-in is unchanged by these settings.
