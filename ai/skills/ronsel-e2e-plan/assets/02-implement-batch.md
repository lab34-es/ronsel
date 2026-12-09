# Implement one batch of end-to-end flows

## The task

Implement one batch of <<size>> flows from `<<SUITE>>/prompts/flow-catalogue.md` as Ronsel flows that pass against the local stack.

The batch number comes with the request ("batch 3"). If none was given, take the first batch in the catalogue's progress table that still has a flow marked `todo`, and say which one you picked.

The request may also name one flow ("flow 12"). Then implement that catalogue entry only. Everything below applies to it in the same way, and it shares the record of its batch with the batch's other flows.

## Where this sits

`<<SYSTEM>>` is <<what the system is, in one sentence>>. <<What protected it before this suite, in one clause>>, so an end-to-end regression suite is being built with Ronsel: <<N>> flows, in <<B>> batches of <<size>>. An earlier session built the foundation in `<<SUITE>>/`: a local stack, and the Ronsel applications for <<calling the system, seeding and reading its data, driving its background work, and faking its outbound dependencies>>. Earlier batches may have added to it. You start with no memory of any of that, so read before writing:

1. `<<SUITE>>/README.md`, for how to run things and the conventions to follow. If it does not exist, the foundation has not been built: stop and say so, since `<<SUITE>>/prompts/01-setup-base.md` has to be carried out first.
2. Your batch's entries in `<<SUITE>>/prompts/flow-catalogue.md`, plus its glossary.
3. The code each entry points to, under `<<TARGET>>`. Read the functions, not just their names; the catalogue is a map, and the code is what you are testing.
4. <<The neighbours: which sibling folders show the real order of calls and the payloads, or the other side of an integration, and that they are read-only. Delete this item when there are none.>>
5. Ronsel's documentation (<<where it is on this machine, and https://ronsel.lab34.es/docs/>>) for flow syntax: `flows`, `step-blocks`, `tests`, `memory`. And one or two existing flows under `<<SUITE>>/flows/` for the house style.

The commands named below are npm scripts run in `<<SUITE>>/`. The README has the full list.

## Keeping the state on disk

A batch is long. A handful of catalogue entries can turn into more than twenty flow files, and a session can run out of context before it writes its report. When that happens the earlier conversation is replaced by a summary, and whatever lived only in the conversation is as reliable as that summary. So nothing about the state of the batch lives only in the conversation.

**Before the first edit.** Run `git status --short` in `<<TARGET>>` and note what it shows. Take a snapshot with `npm run snapshot -- before-batch-N` (`before-flow-NN` for a single flow): the suite may not be committed, and the snapshot is what you compare against and restore a file from. Then run `npm run suite` and write the pass and fail counts down as the baseline. If the baseline is red, say so before you go on.

**The record.** `<<SUITE>>/prompts/batch-N-record.md` holds the state of the batch. Create it before you write the first flow. If it exists already, an earlier session worked on this batch: read it and continue from it. Its layout:

- a status line: which entries are done, which one is in progress, and when;
- "How far to trust this file": a table of which parts were verified, how, and which are still claims;
- "Before the first edit": the `git status` output, the snapshot name, the baseline counts;
- "Files": one row per flow file, with whether it ran alone twice, the change that broke its copy, and the first step that went red;
- "Scenarios": per catalogue entry, each scenario with the file and step that covers it, or the reason it is not covered;
- "Suspected defects": file, function and line, what happens, and the flow that pins it;
- "Changes to the base";
- "Suite": the commands and the counts;
- "For the next batch".

**Scenarios first.** When you have read an entry and its code, write the entry's scenarios into the record: each behaviour, each refusal and error path, each "Watch for" note. That list is your plan for the entry. As the flows get written, each line gets the file and step that covers it, or the reason it is not covered.

**One entry at a time.** Finish a catalogue entry before you start the next: its files written, each run alone twice, each seen to fail, the record and the entry's row in the progress table brought up to date. A session that stops at any point then leaves finished entries and at most one unfinished one.

**Write it down when it happens, not at the end.** Right after a file passes, after a break run (what you changed and the first step that went red), when a suspected defect is confirmed (file, function, line, and the flow that pins it), and when you change the base.

**After a summary.** If your conversation now begins with a summary of earlier work, stop writing. Re-read this prompt, "Conventions for flow files" in the README, and the record. The files and the record are the state. Where the summary says a file was verified and the record does not, verify it again. Say in the report that this happened and at which point.

**Keep the conversation small.** Run flows with `npm run check -- <flow>...`, which prints one line per flow and, for a red one, the failing step; `npm run flow` prints every step of every run into your context. Reading you only need the conclusion of (the order of calls a client makes, where a column is read) can go to a subagent when you have one. What you are going to assert, read yourself.

## What a finished flow looks like

**It covers the scenarios in its catalogue entry**, including the refusals and error paths. A flow that only walks the happy path fails only when everything is broken. When an entry's scenarios need different seed data, or would pile up in one file where the first failure hides the rest, split them into several flow files following the README's naming convention. Every file carries the catalogue number in its frontmatter.

**It asserts on state, not only on the response.** For each step that changes something, check what the system actually did: <<the rows, history entries, queue entries, outbound requests and recorded messages that matter in this system, named>>. The response body alone often says little.

**It stands alone.** It seeds its own <<the fixtures every flow needs>> and whatever else it needs, and it passes when run by itself, when run twice in a row, and when run with the rest of the suite.

**It has been seen to fail.** Before calling a flow done, break it once on purpose and watch the key assertion go red. Ronsel's `test` blocks are not templated, so a `{{ memory.x }}` written there is compared as literal text, and an `$expr` that reads a key nobody wrote can pass or fail for the wrong reason. A flow that has only ever been green has not shown that it tests anything.

Break a copy of the flow, never the flow itself: `npm run break -- <flow> '<substitution>'` applies the change to a copy, runs it, says at which step it went red, and removes the copy. Prefer a change the system has to notice, a different seed or request, over flipping the expected value: a copy that goes red at a fixture's own expectation has shown nothing about the system. Write the change and the first red step into the record.

**It reads as documentation.** The prose between steps says what the scenario is and why the expected outcome is correct, in terms someone on <<the team that owns the system>> would recognise.

## When the system does something that looks wrong

This suite is a regression net, so it records what the code does today. When you hit behaviour that looks like a defect, don't change the application code and don't write the assertion for the behaviour you would have expected. Assert what actually happens, say in the flow's prose that it is a suspected defect and why, and list it in your report. A suite that starts red because of old bugs is no use as a safety net, and a scenario quietly left out hides the finding.

The catalogue's "Watch for" notes are leads from reading the code, not test results. Confirm each one before asserting it either way.

## Working within the base

Put reusable logic in the shared applications: a new method, a new fixture builder, a new answer from a fake. Flows should stay declarative. Document a new method with JSDoc, which is what Ronsel displays, and add a recipe to the README when you introduce a technique that later batches will need.

If the base cannot do something a scenario needs, extend it when the change is small and stays inside `<<SUITE>>/`. Otherwise mark that scenario `blocked` in the catalogue with the reason, and carry on with the rest of the batch. A batch with most flows done and one honestly blocked is a good result; a batch stalled on one scenario is not.

Stay inside `<<SUITE>>/`. Do not modify <<the application's code, configuration, deployment files and env files: name the folders and files>>, the Ronsel repository or `node_modules`. Do not connect to any shared environment<<; name the files that hold real hosts or credentials, if there are any>>. Do not commit, push or switch branches.

Keep to your own flows. If you notice a problem in an earlier flow, note it in the report. Touch another batch's flow only when your own change to shared code broke it.

## Verifying

Run each new flow headlessly as you finish it. When the batch is complete, run the whole suite, every flow written so far, and confirm that your shared-code changes broke nothing. Record the command you used and the pass and fail counts. If something fails and you cannot fix it within the batch's scope, leave it failing and report it with the output; do not disable it or loosen the assertion to get a green run.

## Updating the catalogue

In the progress table of `<<SUITE>>/prompts/flow-catalogue.md`, set each of your flows to `done`, `partial` or `blocked`, list the flow files, and add a short note for anything not covered or any suspected defect. Do this for an entry when that entry is finished, not for all of them at the end; an entry you have started and not finished is `partial`. Write the note from the flows and the record: each sentence of it should be something a step asserts. Later sessions and the person reviewing this work read that table to see where things stand, so it has to match reality.

## Report

Complete the record first, then write the report from the record and the files, not from memory. `npm run changed -- before-batch-N` lists what you changed; use it for the changes to the base, and to confirm that no flow of another batch is in the list unless you meant it to be.

End with:

- for each flow: the files, the scenarios covered, and the scenarios not covered with the reason;
- suspected defects: file and function, what happens, and which flow pins it down;
- changes to the base: new methods, fixtures, fakes and README recipes;
- the suite result, with the command used;
- anything the next batch should know that is not already in the README;
- the path of the record, and whether your conversation was summarised on the way.

The batch is then audited in a fresh session with `<<SUITE>>/prompts/03-audit-batch.md`. Do not audit your own batch in the same session.
