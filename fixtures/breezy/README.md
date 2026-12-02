# Breezy fixtures

PII-free HTML fixtures for the P11 Breezy adapter (`docs/SPEC.md` §16, §21). Every person, company, email and
answer here is invented.

Breezy renders its application form in React from the `#portal-data` payload shipped with the apply page, so each
fixture page carries that payload and the rendered form the payload produces: one control per questionnaire item,
named after the item's `_id`. The reader reads the payload; the filler and verifier meet the rendered controls.

| File | Covers |
|---|---|
| `apply.html` | The apply page: standard candidate fields, a dropdown, a multiple-choice question, a text question, a textarea and the resume upload, beside a newsletter form the reader must ignore |
| `custom-fields.html` | Radio group, checkbox group and a conditional field revealed by a radio answer |
| `captcha.html` | A visible reCAPTCHA widget that must stop a submit |
| `confirmation.html` | The board's thank-you page |
| `fixture-runtime.js` | The conditional reveal, as the board renders it |

`tests/logic/bundle-b-fixture-server.ts` serves them on `127.0.0.1` with a random port and records a fake submit.
Tests never click Submit, and no fixture points at a real board.
