---
name: ronsel-e2e-plan
description: Plan end-to-end test coverage of a codebase with Ronsel. Reads the code, lists the major and most critical flows worth covering (anything tied to the system's core transaction, or where the logic is most complex), waits for the user to confirm the list, then writes a kit of phase prompts to e2e/NAME/prompts/, where NAME is the repository or folder name (01-setup-base.md, 02-implement-batch.md, 03-audit-batch.md, flow-catalogue.md), for later sessions to carry out. Use this whenever the user asks which flows of a repository to cover with e2e tests, wants its critical flows identified or listed for Ronsel or a tool like it, asks for an e2e test plan, or wants prompts for setting up and writing an e2e suite in batches, even if they do not name this skill.
license: MIT
---

# Plan end-to-end coverage with Ronsel

This skill turns a codebase into a plan for an end-to-end regression suite written with Ronsel. It has two stages, with the user's confirmation between them:

1. **Identify.** Read the code and list the flows that most deserve end-to-end coverage. List them only.
2. **Write.** Once the user confirms the list, write a kit of prompts that fresh sessions carry out, one phase at a time, to build the suite.

The kit is the product. The sessions that carry it out start with no memory of this one and can each run for hours, so what you write here decides whether they test the right things. Nothing in this skill writes a flow, an application or any test code.

## What the request can carry

The user's message, or the arguments passed with the invocation, may say:

- **Which code.** A path in the request, otherwise the current directory.
- **What "most critical" means.** The user's words when they gave any ("anything related to reservations"). Otherwise: anything tied to the system's core transaction, or where the code logic is more complex. Work out from the code what the core transaction is, and say which one you took so the user can correct it when they see the list.
- **Batch size.** Five flows per batch unless told otherwise.

Do not open with questions about these. A list built on a sensible reading is quicker for the user to correct than a questionnaire is to answer.

## Stage 1: identify the flows

### Read the code

A flow, here, is a behaviour that somebody outside the system can trigger and observe. It starts with a request, a message or a scheduled job, it changes state, and it ends in something visible: rows, an outbound call, a message sent. The happy path, its variants, its refusals and its error paths belong to one flow.

Read in this order, and read functions, not file names:

1. **Entry points.** Routes and their handlers, message consumers, scheduled commands, and the middleware in front of them: who may call, and as whom.
2. **The core transaction.** The entity the system exists to manage, its statuses, and every place a status changes. The transitions are the spine of the list.
3. **Work that happens later.** Queued jobs, delays, retries, cron commands, clean-ups.
4. **What the system talks to.** Other services, payment, mail and SMS, files. A flow's outcome is often one of these calls.
5. **Where the logic is dense.** Long functions, queries with many conditions, dispatchers that pick one of many handlers, allocation, pricing, permissions, time windows, concurrency. These earn a flow even when they have nothing to do with the core transaction.
6. **Neighbours.** A frontend or client in a sibling folder shows the real order of calls and the payloads.

Stage 2 needs facts you pass on the way, so keep them as you read: the branch, commit and date you read; how the repository runs the system locally and on which ports; which tests exist and what the pipeline runs; the kinds of caller and how each is authenticated; where logged-in state lives; the datastores, and whether the repository can create its own schema from scratch; configuration values the code compares with stored ids; each outbound dependency and how the code reaches it; settings that change behaviour; the files that hold real hosts or credentials.

On a large codebase, read the core transaction yourself and hand the periphery (jobs, cron commands, helpers, integrations) to subagents. Keep track of which flows rest on your own read and which on a report. The catalogue says so, because a later session should treat the second kind as leads.

### Size and order

Size a flow so that one session can implement a batch of them: an entry usually becomes one to eight flow files. Split when two paths need different actors and seed data. Merge when they differ by one input.

Put the core-transaction flows first. Order the list so that each batch shares code and a theme, since a batch session reads that code once, and so that earlier flows exercise what later ones build on.

There is no target count. A small service may have eight flows worth covering and a large one fifty. Two kinds of thing stay off the list:

- What is neither tied to the core transaction nor complex: plain create, read, update and delete, settings, pass-through proxies. When a listed flow cannot work without one of these, it is a means for that flow, not a flow of its own.
- What a unit test covers better. Dense logic earns a flow when it is reached through an entry point and its rules show in what the system stores or answers. A function that can only be judged by calling it directly does not, however intricate it is.

### Show the list, and stop

Reply with the list and nothing else of substance: no account of how you read the code, no excerpts, no file. The user asked for a list to react to, and anything more buries it. Use this shape:

```
**Most critical means:** <the criterion in one line; say "inferred" when it is yours>

**Tier 1: <the core transaction>**

1. **<Name>**: <one line on what it covers, with the refusals or variants that make it worth a flow>
2. ...

**Tier 2: complex logic elsewhere**

N. ...

<count> flows in <batches> batches of <size>: <1-5 theme; 6-10 theme; ...; say so when the last batch is shorter>.

When you confirm, I will write the prompts to `<full path of e2e/<name>/prompts/>`. Tell me what to add, drop, merge, split or reorder, or confirm.
```

Keep each entry to one line of about twenty words: what the flow covers and what makes it worth one. Response codes, event names and suspected defects belong in the catalogue, where stage 2 puts them. A list the user can take in at a glance gets corrected; a wall of detail gets waved through.

Then end the turn. Write nothing to disk before the user confirms, drafts included: the list is a proposal, and a kit written from an unconfirmed list has to be rewritten when the list changes.

When the reply changes the list, apply the changes, show the renumbered list and wait again. When it changes the list and also says to go ahead, apply the changes and write; the report then gives the final list, numbered, since the user has not seen those numbers. Either way, look at the batches again after a change: a batch that was a theme before a flow left it may need a neighbour swapped in.

## Stage 2: write the kit

### Where

`e2e/<name>/prompts/`, under the directory the session is running in. `<name>` is the name of the repository the code lives in (the folder name of its git top level), or the folder's own name when it is not a repository. For code at `~/work/shop-api` in a session started in `~/work`, that is `~/work/e2e/shop-api/prompts/`. If the user names another place, use theirs.

`e2e/<name>/` is the suite directory: phase 1 builds the Ronsel project there, next to `prompts/`. Paths in the kit are relative to the directory the sessions will be started in, which is the one you are in now, except paths into the code, which are relative to the system under test. Each prompt names both places.

If the folder already holds a kit, it is in use: its progress table and its batch records are somebody's work. Say what is there and ask whether to extend it or to write elsewhere. Never reset a progress table.

### What

| File | Phase | What a session does with it |
|---|---|---|
| `01-setup-base.md` | 1, once | Builds the foundation: local stack, Ronsel project, fakes, helper commands, one walking-skeleton flow, the README |
| `02-implement-batch.md` | 2, once per batch or per flow | Implements one batch of the catalogue and keeps a record of it |
| `03-audit-batch.md` | 3, after each batch, in a fresh session | Checks a batch reported as finished against what is on disk |
| `flow-catalogue.md` | read by every phase | The confirmed flows as entries, in batches, with the progress table |

Phase files are named `<phase number>-<phase name>.md`. Add a phase only when this system needs one. The usual case is `00-<what>.md`: a request that has to land somewhere else before the setup, such as a capability Ronsel lacks for this system. Write it for a session in that other repository, and keep this project's names out of it when that repository is public.

### How

Templates for the four files are in `assets/`, next to this file. They come from a suite of 40 flows that was built this way, and they hold two kinds of text:

- **Process**, outside any markers: keeping the state of a batch on disk, showing that each flow can fail, auditing in a fresh session. It is there because sessions ran out of context, reported work they had not verified, and wrote assertions that could not fail. Keep it, and adjust names to this system.
- **Slots**, written `<<like this>>`: replace each with facts about this system and remove the markers. Some slots hold one value (`<<SUITE>>` is the suite directory, `<<TARGET>>` the path of the system under test, `<<SYSTEM>>` its name); most describe what belongs there.

Fill slots with what you verified in the code. Where a statement rests on a subagent's report or on inference, say so in the sentence. The sessions that read the kit act on it without deriving it again, so a guess written as a fact costs them hours.

The templates assume a service with an HTTP API, a database, background jobs and outbound HTTP calls. Where this system is shaped differently, rewrite the paragraph around what it has: dependencies that are executables or files, pushes over a socket, a data folder in place of a database. Delete what has no counterpart (no queue, no login state, nothing that depends on elapsed time) instead of leaving a vestige. The process text is fixed in its intent, not its wording. Only the names other prompts refer to have to stay: the README's section titles, the parts of the batch record, the command names.

Read `references/ronsel.md` before writing the Ronsel section of the setup prompt. Ronsel changes between versions, so write as fact only what you confirmed against the current one and turn the rest into spikes for phase 1.

The catalogue entries are most of the work. Each one has to let a fresh session start without rediscovering the flow:

- **Entry points:** the routes, messages or commands involved.
- **Cover:** the scenarios, one sentence or bullet each, with the names the code uses for statuses and answers, including the refusals and the error paths. A session that is only told the happy path writes a flow that fails only when everything is broken. Leave out message strings and payload detail the session will read in the code anyway.
- **Read:** the files and functions that implement it. Write code references as `Class::method` or `path/to/file.ext::function`, so the checker below can confirm they exist.
- **Needs:** what this flow needs from the base beyond the common fixtures: a fake that can refuse, time travel on a column, a worker step.
- **Watch for:** behaviour that looks odd, and traps. These are leads for the session to confirm, and the catalogue says so. Each one costs a batch session time, so keep the three or four that would change what it asserts or take it an hour to find.

An entry at the right level of detail, from an invented flight system:

```
### 7. Cancelling a flight that has a payment

- **Entry points:** `POST /flight/{id}/cancel`; job `RefundPayment` on queue `payments`.
- **Cover:** A cancellation more than 24 hours ahead sets the flight to `cancelled`, frees the table and queues a full refund. Inside 24 hours the status is `cancelled_late` and no refund is queued. A flight that is already `seated` answers 409 and changes nothing. When the payment provider refuses the refund, the job is retried and the flight stays `refund_pending`.
- **Read:** `FlightController::cancel`; `Flight::releaseTable`; `app/Jobs/RefundPayment.js`.
- **Needs:** payment provider fake that can refuse; time travel on `flight.starts_at`.
- **Watch for:** `cancel` appears to compare `starts_at` with server time, while flight are stored in the airport's time zone.
```

Everything in the catalogue comes from reading; nothing was run. The template says so, and anything that depends on how a library or the runtime behaves goes under "Watch for", not "Cover".

A flow the user dropped is out of the catalogue and out of the suite's scope. When a remaining flow still uses something of it as a means, say so in "Reading the entries", and do not ask phase 1 to build what only dropped flows would need.

Four things keep the kit safe to commit and to hand to another session:

- Name configuration variables, never copy their values. No real host names, credentials or personal data.
- When the system needs a schema or reference data that the repository cannot produce, the setup prompt says where the structure comes from and makes a missing structure a point to stop and ask. It never sends a session to read a dump that holds real data.
- Real data can also sit in the working copy itself: a local database file, a data folder, an env file with live keys. The prompts declare it off limits by name, and when the system cannot run without touching it, the setup prompt says how the stack keeps away from it, for instance by running from a copy with its own data folder.
- The prompts tell sessions to stay inside the suite directory and not to commit or push. Name the application's own folders and files that are off limits.

### Check

Run the checker from this skill's folder:

```
python3 scripts/check_kit.py <prompts directory> <path to the code>
```

It fails on slots left in a file, a progress table that disagrees with the entries, and a missing phase file. It lists, for you to resolve: paths and functions the kit cites that it cannot find in the code, flow and batch counts in the prose that disagree with the catalogue, a "flow N" or "batch N" beyond what the catalogue holds (the templates' examples need adjusting for a small kit), URLs with a host, and lines that look like a secret's value. Fix what is wrong and leave what is right.

Then compare the catalogue with the final list: every flow has an entry under the name the user saw, and nothing they dropped is still there.

### Report

Keep it short:

- where the files are;
- the prompt to give for each phase (the catalogue's "How to use" table has them), and that each runs in a fresh session;
- what phase 1 will stop on unless the user provides it first, such as a structure-only schema;
- which flows rest on a secondary read;
- what the checker listed and you left as it is, with the reason.
