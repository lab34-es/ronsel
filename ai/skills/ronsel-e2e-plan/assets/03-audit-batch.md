# Audit a batch that was reported finished

## The task

A session reported one batch of end-to-end flows for `<<SYSTEM>>` as finished. Check that claim against what is on disk, close the gaps you find, and leave a record somebody can rely on.

The batch number comes with the request ("batch 2"). The request may also name one flow ("flow 7"); then audit that entry only.

## Why this exists

A batch session reads a lot of code, writes twenty or more flow files and runs them many times. It can run out of context on the way: the earlier conversation is then replaced by a summary, and what the session writes afterwards (the report, the notes in the progress table, the record) is only as good as that summary.

A green suite does not settle it. Green says that the assertions that exist pass. It does not say that every scenario of the catalogue entry has an assertion, that each assertion can fail, or that the notes describe what the flows show.

You start with no memory of the batch, and that is the point. Take nothing on trust that you can check by reading a file or running a flow. The record, the progress table and any earlier report are claims.

## Read first

1. `<<SUITE>>/README.md`, for how to run things and the conventions.
2. `<<SUITE>>/prompts/02-implement-batch.md`. "What a finished flow looks like" and "When the system does something that looks wrong" are the standard you hold the batch to. Its limits ("Working within the base") bind you as well, and so does "Keeping the state on disk".
3. The batch's entries in `<<SUITE>>/prompts/flow-catalogue.md`, the glossary, and the batch's rows in the progress table.
4. `<<SUITE>>/prompts/batch-N-record.md`. It says which of its parts rest on evidence and which are claims. If there is no record, start one in the layout the batch prompt describes and fill it as you go.

Read the flow files and the code of one catalogue entry when you get to that entry, not all of them at the start.

The commands named below are npm scripts run in `<<SUITE>>/`.

## Before you change anything

1. `git status --short` in `<<TARGET>>`. Nothing under <<the application's code, configuration, deployment files and env files: name the folders and files>> may be modified or new because of the suite. If something is, stop and say so; do not revert it yourself.
2. `npm run snapshot -- before-audit-N`, so that `npm run changed -- before-audit-N` can list at the end what the audit changed.
3. `npm run stack:status`, then `npm run suite`. Write the command and the pass and fail counts into the record as the baseline. If a flow outside your batch is red, note it and leave it.

## What to check

Work through one catalogue entry at a time, and write what you find into the record before you start the next entry.

**1. Every scenario has a step.** From the catalogue entry, write the list of its scenarios: each behaviour it describes, each refusal and error path, each "Watch for" note. For each one find the step that asserts it, and write file and step description into the record under "Scenarios". A scenario without a step is either not covered for a reason that holds (it belongs to another flow, which you name; it cannot be produced from outside, and you say why), or it is a gap. Close a gap by writing the steps or the file, under the rules of the batch prompt.

**2. No assertion that cannot fail.** Read the `test:` blocks for the known traps. The README's "Known limits and workarounds" has the current list; these have all been seen:

- `{{ memory.x }}` inside `test:`, which is compared as literal text;
- an `$expr` that reads a key no step wrote;
- a top-level `body:` whose expected value is falsy, which Ronsel skips;
- a step that changes something, with no step after it that looks at what changed (the row, the history, the queue, what the fakes received);
- an expectation on what a fixture returned, presented as a check of the system.

**3. Break each file yourself.** Choose your own change, not the one the record lists, and aim it at what the file is about: for a file that pins a suspected defect, at the step that pins it. Change a seed or a request so that the system has to answer differently; flipping the expected value only shows that the assertion is evaluated. Use `npm run break -- <flow> '<substitution>'`: it runs a changed copy, never the flow itself, and says where the copy went red. Write the change and the first red step into the record. A copy that goes red at a fixture's own expectation, or stays green, is a finding.

**4. Every claim has a step.** Take each sentence of the batch's notes in the progress table, and each line under "Suspected defects" and under anything the record lists as not covered. Find the step that asserts it, or the place in the flow's prose that says it is described and not asserted. For a suspected defect, open the function: confirm file, function and line, and that the code does what the note says. Keep the word "defect" only where you can say why the behaviour looks unintended. Correct a note that says more than the flows show, and one that says less.

**5. Each file stands alone.** Run each file by itself twice in a row (`npm run check -- <flow> <flow>` prints one line per run). Afterwards no copy from a break run is left under `flows/`, and the tables the README lists under "Rows in a table every flow shares" hold no row the batch's flows should have removed.

**6. The base.** For each method the record lists as new: it has JSDoc, `npm run capabilities` shows it, and the README mentions it where the record says. `npm run typecheck` exits 0.

## Fixing what you find

Fix it when it is inside the batch: its flow files, its record, its rows in the progress table, the methods and README parts the batch added. The limits of the batch prompt apply unchanged: stay inside `<<SUITE>>/`, no change to application code, no shared environment, no commit, push or branch switch.

Do not loosen an assertion to get a green run. When a flow's prose or a note is wrong about what the system does today, correct the prose or the note, and the assertion with it if it only passed by accident.

Leave style alone. A flow that is correct and clear is not rewritten because you would have written it differently. Do not touch flows of other batches; note what you see in them.

## Finish

1. `npm run typecheck` and `npm run suite`. Write command and counts into the record. `npm run changed -- before-audit-N` gives the list of what you changed.
2. Set the record's status line to audited, with the date, and replace its "How far to trust this file" table with what you verified and how.
3. Bring the batch's rows in the progress table in line with what you found: status, files, notes.
4. Report:
   - what you confirmed, per catalogue entry;
   - what was wrong and what you did about it;
   - what is still open;
   - what you did not check, said plainly;
   - the suite result with the command, and the path of the record.
