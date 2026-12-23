---
"payload-auth-plugin": minor
---

Sign-ins with different providers or plugins, for example in two tabs, no longer interfere with each other. Every OAuth 2.0 sign-in is now checked to confirm that it returns to the browser that started it. Update the client and server together: a sign-in in progress during the upgrade must be started again. `AuthClient` now formats the plugin name the same way as the server.
