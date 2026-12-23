---
"payload-auth-plugin": patch
---

A failed OAuth sign-in now redirects to `errorRedirectPath` with `error` and `message` query parameters, as the docs always said, instead of showing raw JSON. Code that calls the OAuth callback directly and reads the JSON error now gets a `302`. Password and session responses are unchanged. The server log now says which setting refused a sign-in: `allowOAuthAutoSignUp`, `allowVerifiedLink` or database transactions.
