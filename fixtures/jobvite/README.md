# Jobvite fixtures

PII-free HTML fixtures for the P11 Jobvite adapter (`docs/SPEC.md` §16, §21). Every person, company, email and
answer here is invented.

Jobvite's apply page is an Angular app that ships its form as `preloadedData`: the personal-information fields and
the employer's pre-screening questions. It also shows a data-consent gate before the application form, and its
resume control sits outside that form. The fixtures keep all three shapes.

| File | Covers |
|---|---|
| `apply.html` | The consent gate, the hidden application form, the page-level resume control and the `preloadedData` payload |
| `custom-fields.html` | Dropdown, radio group, checkbox group and textarea from the same payload |
| `captcha.html` | A visible hCaptcha widget that must stop a submit |
| `closed.html` | The board's copy for a posting that no longer takes applications |
| `confirmation.html` | The board's thank-you page |
| `fixture-runtime.js` | The consent gate and the attached-resume list, as the board renders them |

Known gap, reported not worked around: a posting whose pre-screening questions sit on a second step needs the
executor to page through it (`JOBVITE_NEXT_SELECTOR`). This adapter reads, fills and verifies the step it is shown;
paging belongs to the executor (P9), which owns the flow.

`tests/logic/bundle-b-fixture-server.ts` serves them on `127.0.0.1` with a random port and records a fake submit.
Tests never click Submit, and no fixture points at a real board.
