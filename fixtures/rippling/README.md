# Rippling fixtures

PII-free HTML fixtures for the Rippling adapter (`docs/SPEC.md` §16, §21). Every person, company, email and
answer here is invented.

Re-recorded from Rippling's current live `/apply` page: one React `<form>` whose controls carry `data-testid`
names, whose labels are spans referenced by `aria-labelledby` (the form itself has no test id), whose uploads
have no name or id, and whose selects are ARIA comboboxes rather than native `<select>` elements.

| File | Covers |
|---|---|
| `apply.html` | The application form: the résumé upload with no control name, text and email fields, a native placeholder-shaped field, the country combobox with the listbox its script renders, a radio group, a checkbox group and the cover-letter upload, beside a decoy form |
| `custom-fields.html` | A native select, radio group, checkbox group and a conditional field |
| `captcha.html` | A visible Cloudflare Turnstile widget that must stop a submit |
| `confirmation.html` | The board's thank-you page |
| `fixture-runtime.js` | The combobox and the conditional reveal, as the board renders them |

`tests/logic/bundle-b-fixture-server.ts` serves them on `127.0.0.1` with a random port and records a fake submit.
Tests never click Submit, and no fixture points at a real board.
