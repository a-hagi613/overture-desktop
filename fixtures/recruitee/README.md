# Recruitee fixtures

PII-free fixtures for the P10 Recruitee adapter (`docs/SPEC.md` §16, §21). Every person, company, email and
answer is invented. Recruitee serves the candidate form at the posting's `/c/new` page, so prep reads that page
over HTTP and the tests exercise the rendered form in the browser.

| File | Covers |
|---|---|
| `standard.html` | Text, email, phone, location, URL, resume upload and textarea under `candidate[...]` names |
| `captcha.html` | A visible hCaptcha widget that must stop a submit |
| `confirmation.html` | The board's thank-you page |

The tests serve these on `127.0.0.1` and never click Submit; no fixture points at a real board.
