# Gem fixtures

PII-free HTML fixtures for the P11 Gem adapter (`docs/SPEC.md` §16, §21). Every person, company, email and answer
here is invented.

Gem renders its guest application form client-side as one hosted form with a fixed id. The fixture keeps that shape,
including the privacy-consent checkbox a Gem posting carries.

| File | Covers |
|---|---|
| `apply.html` | The application form: text, email, phone, a native select, radio and checkbox groups, the privacy consent and the resume upload |
| `custom-fields.html` | Select, radio group, checkbox group and a conditional field |
| `captcha.html` | A visible hCaptcha widget that must stop a submit |
| `confirmation.html` | The board's thank-you page |
| `fixture-runtime.js` | The conditional reveal, as the board renders it |

`tests/logic/bundle-b-fixture-server.ts` serves them on `127.0.0.1` with a random port and records a fake submit.
Tests never click Submit, and no fixture points at a real board.
