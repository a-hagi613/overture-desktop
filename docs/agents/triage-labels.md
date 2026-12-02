# Triage Labels

The skills speak in terms of five canonical triage roles. This file maps those roles to the actual label strings used
in `a-hagi613/overture-desktop`'s issue tracker.

| Role in the installed skills | Label in this repo | Meaning                                  |
| ---------------------------- | ------------------ | ---------------------------------------- |
| `needs-triage`               | `needs-triage`     | Maintainer needs to evaluate this issue  |
| `needs-info`                 | `needs-info`       | Waiting on reporter for more information |
| `ready-for-agent`            | `ready-for-agent`  | Fully specified, ready for an AFK agent  |
| `ready-for-human`            | `ready-for-human`  | Requires human implementation            |
| `wontfix`                    | `wontfix`          | Will not be actioned                     |

When a skill mentions a role (e.g. "apply the AFK-ready triage label"), use the corresponding label string from this
table.

Two labels are specific to this repo:

| Label                | Meaning                                                                                       |
| -------------------- | --------------------------------------------------------------------------------------------- |
| `do-not-auto-merge`  | The PR waits for the owner; every other green PR squash-merges on its own.                     |
| `high-risk`          | Auth, encryption, submit path or server deploy: CI runs the full E2E suite.                    |

Edit the "Label in this repo" column to match whatever vocabulary the tracker actually uses.
