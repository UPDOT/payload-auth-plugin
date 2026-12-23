---
"payload-auth-plugin": minor
---

`AuthClient` uses the current site's address in the browser when you set neither `payloadBaseURL` nor `NEXT_PUBLIC_PAYLOAD_AUTH_URL`, so one build can run in several environments (#138). `signin().oauth()` accepts the ID of your own providers, and the provider config types are exported from `payload-auth-plugin/providers` (#136).
