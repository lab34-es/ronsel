# Set up the base for Ronsel end-to-end tests of <<SYSTEM>>

## What this is for

`<<SYSTEM>>` (<<where it is: "this repository", or the path `<<TARGET>>`>>) is <<what the system is and does, in two or three sentences, in the terms its team uses>>. <<What protects it today: which tests exist, what they depend on, what the pipeline runs.>> We want an end-to-end regression suite, written with Ronsel, covering the <<N>> flows listed in `<<SUITE>>/prompts/flow-catalogue.md`.

This session builds only the foundation. The flows are written later, <<size>> at a time, in separate sessions that start from `<<SUITE>>/prompts/02-implement-batch.md` and remember nothing of this one. So the foundation has to be usable from its own documentation: whoever opens `<<SUITE>>/README.md` next should be able to write a flow that <<seeds data, calls the system the way its real clients do, fakes a dependency and asserts on what changed>>, without rediscovering what you learn here.

## What done looks like

1. A local stack (<<what it consists of: runtime, datastores, brokers>>) that starts from a clean machine with one command, holds <<the schema plus a baseline of invented reference data>>, and cannot reach any shared environment or <<send real mail, SMS or payments>>.
2. A Ronsel project in `<<SUITE>>/` whose applications let a flow do all of these: <<call any entry point under each caller identity; keep somebody logged in across steps; seed and read the datastore; run scheduled commands and queued jobs; fake each outbound dependency, including error answers, and inspect what the fake was sent>>.
3. One "walking skeleton" flow that passes headlessly from a freshly reset stack and uses every one of those mechanisms at least once.
4. The commands listed under "Commands the later sessions rely on".
5. `<<SUITE>>/README.md`, describing how to run things and the conventions later sessions must follow.
6. A final report, described at the end.

Writing the <<N>> flows, wiring the pipeline and changing how <<SYSTEM>> behaves are all out of scope.

## The system under test

These were checked against the code on <<date>>, <<branch or commit>>. <<Say which of the points below come from a secondary read.>>

**Running it.** <<Language, framework and versions. How the repository runs the system locally (compose file, scripts), what that needs that this machine lacks, and which ports are already taken here. The e2e stack gets its own ports and project name.>>

**Data and schema.** <<Which datastores. Whether the repository can create its schema from scratch (migrations, a schema file) or depends on a shared database. What the existing tests assume is already in the data. See "The schema" below.>>

**Who is calling.** <<How callers are authenticated, and the file that does it. One table row per kind of caller.>>

| Identity | How it identifies itself | Credential |
|---|---|---|
| <<kind of caller>> | <<header, token, certificate>> | <<what it is checked against>> |

**Logged-in state.** <<Where it lives (a session cookie, a token) and what a flow has to send back on later steps. Delete when there is none.>>

**Work that happens later.** <<The queues and their names, delays, and what a job checks again when it finally runs. The scheduled commands and what triggers them in production. Delete when there is none.>>

**Settings that change behaviour.** <<Debug or feature flags that add routes, skip checks or redirect messages, and the value the e2e stack should use to behave like production. Delete when there are none.>>

**Configuration and stored rows must agree.** <<Where the code compares stored ids with configured values, and ids it hard-codes. Which files hold the variable names, and which of those also hold real hosts or credentials: read them for names only, never copy a value, never point the stack at their hosts.>>

**Outbound dependencies.** <<Say which rows were read line by line and which come from a secondary read, to be confirmed when the fake is built.>>

| Dependency | How the code reaches it | Where |
|---|---|---|
| <<name>> | <<method and URL setting, or SDK; authentication>> | <<file>> |

**Useful neighbours, read-only.** <<Sibling repositories that show the real order of calls or the other side of an integration, with the files worth opening. Delete when there are none.>>

## Ronsel

Ronsel runs flows written as Markdown files whose `step` blocks call methods of "applications", which are TypeScript modules in the project. <<Where its documentation and source are, online and on this machine; the version on npm today; the documentation topics to read before designing anything.>> The package installed in `<<SUITE>>/node_modules/ronsel` is what actually runs, so read its files when behaviour and documentation disagree.

What the documentation and source establish:

- <<How a project (a "context" folder) is laid out and created, and that `<<SUITE>>/` already holds `prompts/`.>>
- <<How flows are run headlessly, what the exit code means, and where the report lands.>>
- <<What a method returns, what a `test` block can assert, and that `test` is not templated.>>
- <<Which built-in helpers this suite will use for this system: HTTP with or without the cookie jar, which database client, brokers, the browser.>>
- <<How a dependency is faked, and how the system under test gets pointed at the fake.>>

Things that are uncertain and that the design depends on. Prove each with a small spike before building on it, and write the outcome into the report:

1. <<One numbered item per question you could not settle by reading: what is uncertain, why this suite needs it, what to find out.>>

Where Ronsel falls short, work around it inside `<<SUITE>>/applications/` when that is clean. Do not edit the Ronsel repository and do not patch `node_modules`. List every gap in the report so it can be raised with Ronsel's maintainers.

## Bridging the two

These are recommendations with their reasons. Depart from one if you find something better, and say why in the report.

**System application.** One Ronsel application for <<SYSTEM>>, with shared plumbing that <<adds the identity headers, keeps the login state from step to step, and lets a step choose which caller it is>>. Give it one documented method per entry point (<<where they are defined, and which to leave out: debug-only ones, and those no catalogue flow uses>>). Doing them all now is mechanical, and it saves each later session from adding plumbing.

**Data application.** Seeding and assertions against <<the datastore>>, with these kinds of method:

- fixture builders for the things nearly every flow needs: <<list them>>;
- a read method for assertions<<; and, when outcomes in this system depend on elapsed time, a "time travel" method that backdates timestamp columns>>.

<<Keep when outcomes depend on elapsed time, and delete otherwise, together with every other mention of time travel in this prompt: "Flows cannot wait (the real waiting times in this system, such as an expiry or a reminder), and moving the clock of the whole stack would affect everything at once, which is why time travel means backdating rows.">>

**Isolation.** Each flow creates its own <<top-level fixtures>> and depends on nothing a previous flow left behind. That is what lets flows run alone, repeatedly, and in any order without resetting the database. Load shared reference rows once as a baseline: <<which ones>>.

**Background work.** <<How a flow should drive queues and scheduled commands explicitly, for instance a queue driver that stores jobs plus a "run the worker" step, and why running jobs inline would hide the behaviour that certain catalogue flows exist to test. Name those flows by number. Delete when there is no background work.>>

**Nothing leaves the machine.** <<For each of mail, SMS, payments and push that this system sends: how to make it harmless and observable without changing application code.>> No real access key may ever be configured. If something cannot be made harmless without a code change, stop short of the change and report it.

**Stack and configuration.** Put the stack definition and an env template under `<<SUITE>>/`, <<reusing what the repository already has to build the system>>, with every outbound URL pointing at a fake and invented values for every key and password.

## The schema

<<Where the structure of the datastores comes from: the repository's own migrations, or a structure-only file and its path. What it implies for the stack: engines, modes, ids the code expects. When real data exists nearby (a dump, or in the working copy itself: a local database file, a data folder, an env file with live keys), name it, say that it is off limits (do not look for it, read it or load it), and say how the stack keeps away from it, for instance by running from a copy with its own data folder.>>

Build all reference rows yourself with invented values, so that no real customer, partner or credential data enters the suite. Do not connect to any shared host to fetch anything.

<<Keep when the structure comes from outside the repository, and delete when the repository creates it: "If the structure is missing or incomplete, do not reconstruct it from the application's models; that would produce something that looks right and isn't. Stop and ask.">>

## Constraints

- **Keep changes inside `<<SUITE>>/`.** Do not modify <<the application's code, configuration, deployment files and env files: name the folders and files>>. Other developers and the deployment pipeline depend on those, and test infrastructure must not alter what it tests. If something cannot be made testable without touching them, describe the smallest change that would do it in the report instead of making it.
- **No shared environments.** Never connect to <<the hosts named in which files>>, and never call a real third-party API.
- **No secrets in files that could be committed.** Env files with values stay untracked; commit-ready `.env.example` templates carry names and safe local defaults only.
- **Do not commit, push or switch branches.** Leave the work in the working tree for review.
- **Decide the small things yourself.** Ports, names, folder layout and helper design are yours to choose and document. Stop to ask only <<for this system's own point to stop on, when it has one, such as a schema that is missing or incomplete;>> for access to anything outside this machine, or for a change outside `<<SUITE>>/`.

## The walking skeleton

One flow, kept under `flows/` in its own folder, that proves the chain end to end. It should seed its own <<fixtures>>, and then show:

- <<One bullet per mechanism, each tied to a real entry point of this system: a caller that is refused and one that is accepted; login state carried across steps; a result that depends on a faked dependency; the core transaction carried through its main steps, with assertions on the resulting rows; a queued job asserted in the queue, then processed, with an assertion on what it actually produced; a scheduled command changing state after a time-travel step. Leave out what this system does not have.>>

Run it from a reset stack, then run it again without resetting. It has to pass both times.

## Commands the later sessions rely on

The batch and audit prompts call these by name, from `<<SUITE>>/`. Provide each one and describe it in the README.

| Command | What it does, and why it is needed |
|---|---|
| `npm run stack:up`, `stack:down`, `stack:reset`, `stack:status` | Start, stop, reset to the baseline, and say whether the stack is healthy. |
| `npm run suite` | Runs every flow headlessly and exits non-zero when one fails. |
| `npm run flow -- <flow.md>` | Runs one flow with its full output. |
| `npm run check -- <flow.md>...` | Runs the named flows and prints one line per flow, plus the failing step for a red one. A batch session runs flows hundreds of times, and the full output of each run would fill its context. |
| `npm run break -- <flow.md> '<substitution>'` | Applies a change to a copy of the flow, runs the copy, says at which step it went red, and removes the copy. The flow itself is never changed. This is how a session shows that a flow can fail. |
| `npm run snapshot -- <name>` and `npm run changed -- <name>` | Copies the suite directory aside under a name, and lists what is new, changed or removed since that copy. The suite may not be committed while batches are being written, so a session has no `git diff` to see what it changed and nothing to restore a file from. |
| `npm run capabilities` | Lists every application with its methods. |
| `npm run typecheck` | Type-checks the applications. |

## `<<SUITE>>/README.md`

Write it for a session that has never seen this one. It needs:

- how to start, stop and reset the stack, and how to run one flow and the whole suite;
- the applications and what each is for (`npm run capabilities` lists the methods, so do not duplicate them);
- recipes: seed a scenario, assert on rows, make a dependency answer a certain way, assert on what it received<<, and those of these this system has: run the worker, run a scheduled command, travel in time>>;
- a section called "Conventions for flow files": folders (one per catalogue batch), file names that start with the catalogue number, the frontmatter properties that tie a flow to its catalogue entry and batch, and the saved views used to run everything;
- a section called "Rows in a table every flow shares": the tables flows cannot keep to themselves, and how a flow cleans up after itself there;
- the baseline data and the ids the env file assumes;
- a section called "Known limits and workarounds", including every trap found in Ronsel's `test` blocks.

Document the methods themselves with JSDoc, since that is what Ronsel shows in its UI and gives to anyone writing a flow.

## Final report

End with a report covering:

- what was built and where, and the exact commands to bring the stack up and run the skeleton;
- the outcome of each spike, with the workaround where one was needed;
- Ronsel gaps worth raising upstream;
- decisions where you departed from the recommendations above, and why;
- anything in `flow-catalogue.md` that looks untestable or expensive with this base, by flow number;
- anything you could not verify.

If you stopped before the skeleton passed, say exactly what is finished, what is waiting, and what you need to go on.
