# Flow catalogue: <<SYSTEM>> end-to-end tests

The <<N>> flows to cover with Ronsel, in <<B>> batches of <<size>>. This file is both the specification each batch session works from and the record of where things stand.

## How to use

Start every session in `<<the directory this kit was written from, as an absolute path>>`. Run each of these in a fresh session, one at a time. Batches share the application code and this file, so two running at once would collide.

| When | Prompt to give |
|---|---|
<<Only when a 00- prompt was written, one row: "| Before the setup, in a session in (that repository) | `Read (absolute path of the 00- file) and carry it out.` |". Otherwise delete this line.>>
| Once, first | `Read <<SUITE>>/prompts/01-setup-base.md and carry it out.` |
| Then, for N = 1 to <<B>> | `Read <<SUITE>>/prompts/02-implement-batch.md and carry it out for batch N.` |
| After each batch, in another fresh session | `Read <<SUITE>>/prompts/03-audit-batch.md and carry it out for batch N.` |

A batch can also be done one flow per session: `Read <<SUITE>>/prompts/02-implement-batch.md and carry it out for flow 7.` Several short sessions are less likely to run out of context than one long one.

Each batch keeps its state in `<<SUITE>>/prompts/batch-N-record.md`: which files are verified and how, which scenario is covered where, the suspected defects, the changes to the base. A session that stops halfway is followed by another that reads the record and continues from it.

Between sessions, commit `<<SUITE>>/` or copy it somewhere else. The sessions do not commit. The snapshots they take undo a bad edit to a file; they live inside the suite directory and do not survive losing it.

## Progress

Status is one of `todo`, `done`, `partial` or `blocked`. Batch sessions fill in the last three columns.

| # | Flow | Batch | Status | Flow files | Notes |
|---|---|---|---|---|---|
<<One row per flow, in order, all `todo`: "| 1 | (flow name, exactly as in its heading below) | 1 | todo | | |">>

## Reading the entries

<<What entry points are relative to, for example "Routes are relative to `/api`". Paths under "Read" are relative to the system under test, `<<TARGET>>`.>> Every entry has the same parts: the entry points involved, the scenarios to cover, the code to read, what the flow needs from the base, and things to watch for.

How far to trust an entry: everything here comes from reading the code, and nothing was run, so "Cover" says what the code reads as doing. <<Which flows come from a line-by-line read of which code, on which date and at which branch or commit; which flows, and which kinds of statement (jobs, scheduled commands, helpers), come from a secondary read.>> In both cases "Watch for" notes are leads to confirm in the code, not facts to assert.

## Glossary

| Term | Meaning |
|---|---|
<<One row per term of this system's own vocabulary that a newcomer would not know, with the column or type it corresponds to in the code.>>

<<The statuses of the core entity, in order, and the function that decides the status after each transition. The kinds of caller or the roles, with their values in the code. Delete what does not apply.>>

---

## Batch 1: <<theme of the batch>>

### 1. <<Flow name>>

- **Entry points:** <<the routes, messages or commands involved, in the order a real client uses them>>
- **Cover:** <<the scenarios, one sentence or bullet each, with the names the code uses for statuses and answers; the refusals and error paths; what each leaves behind in rows, queues and outbound calls>>
- **Read:** <<the files and functions that implement it, as `Class::method` or `path/to/file.ext::function`>>
- **Needs:** <<what this flow needs from the base beyond the common fixtures. Delete the line when it needs nothing special.>>
- **Watch for:** <<behaviour that looks odd, and traps for whoever writes the flow: the three or four that matter most. Delete the line when there is nothing.>>

<<Repeat the entry for every flow, numbered through, under a "## Batch N: (theme)" heading every (size) flows, with a "---" line before each batch heading.>>
