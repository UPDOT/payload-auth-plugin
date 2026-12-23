---
"payload-auth-plugin": minor
---

Sign-ins with OIDC providers such as Google are now always checked to confirm that they return to the browser that started them. A provider's `params` can no longer replace security values such as `state`, `nonce` or `redirect_uri`; remove those from your config.
