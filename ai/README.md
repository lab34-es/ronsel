# Ronsel for coding agents

Skills that teach a coding agent to work with Ronsel -- Claude Code, and any
other agent that reads [Agent Skills](https://agentskills.io). They live here,
in the repository of the tool they are about, and are installed from it:
the npm build also copies the flow authoring guide for the CLI and sidebar.

| Skill | What it does |
| --- | --- |
| [`ronsel-flow-authoring`](skills/ronsel-flow-authoring) | Creates, edits and validates Markdown flows using the project's applications. |
| [`ronsel-e2e-plan`](skills/ronsel-e2e-plan) | Reads a codebase, lists the flows most worth covering end to end, and writes the prompts that later sessions carry out to build the suite, batch by batch. |

## Install

### Claude Code

This repository is a plugin marketplace, and this folder is its plugin. One
command adds the marketplace and installs it:

```bash
claude plugin install ronsel --marketplace lab34-es/ronsel
```

The same from inside a session:

```
/plugin install ronsel --marketplace lab34-es/ronsel
```

A Claude Code that does not know `--marketplace` yet takes two steps:
`/plugin marketplace add lab34-es/ronsel`, then `/plugin install ronsel@ronsel`.

The skill is then `/ronsel:ronsel-e2e-plan`, and Claude also reaches for it on
its own when asked which flows of a repository deserve end-to-end tests.

```bash
claude plugin marketplace update ronsel   # fetch what changed here
claude plugin update ronsel@ronsel        # and move the plugin onto it
claude plugin uninstall ronsel@ronsel     # remove it
```

A marketplace of somebody else's does not update itself unless you turn that on
for it, under `/plugin` → Marketplaces.

To offer it to everybody who works in a repository, declare the marketplace in
that repository's `.claude/settings.json` and commit the file; each developer
then installs the plugin once:

```bash
claude plugin marketplace add lab34-es/ronsel --scope project
claude plugin install ronsel@ronsel --scope project
```

Adding the marketplace clones this repository. `--sparse .claude-plugin ai` on
`marketplace add` keeps the clone to the two folders the plugin needs.

### Other agents

The GitHub CLI installs a skill into the folder each agent reads -- Copilot,
Cursor, Codex, Gemini CLI and the others `gh skill install --help` lists:

```bash
gh skill install lab34-es/ronsel ronsel-e2e-plan --agent cursor --scope user
```

`--scope project` puts it in the repository you are in instead of your home
directory. It takes the skill from the latest release of Ronsel, and
`gh skill update` moves it to the next one. `gh skill` is still in preview and
needs a recent `gh`.

### By hand

A skill is a folder. Copy it to where your agent looks for skills:
`~/.claude/skills/` for Claude Code everywhere, `.claude/skills/` for one
repository, `.agents/skills/` for most other agents.

```bash
git clone --depth 1 https://github.com/lab34-es/ronsel.git /tmp/ronsel
cp -R /tmp/ronsel/ai/skills/ronsel-e2e-plan ~/.claude/skills/
```

Copied this way it is `/ronsel-e2e-plan`, without the plugin's prefix, and it
stays as it was on the day you copied it.

## Writing a flow with `ronsel-flow-authoring`

The Claude Code plugin includes both skills. For a separate install, run
`gh skill install lab34-es/ronsel ronsel-flow-authoring --agent codex --scope user`.
Ask the agent to create a flow or name an existing file to change.

Maintain the instructions in [references/authoring.md](skills/ronsel-flow-authoring/references/authoring.md).
The sidebar reads this guide in development. Run `npm run build` to refresh
the packaged copy. A change to its contents refreshes existing conversations
on their next turn. No session version needs to be bumped by hand.

## Planning a suite with `ronsel-e2e-plan`

The skill does not write a flow. It decides what the suite should cover and
writes the instructions for building it, because the sessions that build a
suite run for hours and remember nothing of the one that planned it.

**1. Ask.** Start the agent in the folder the suite should live under -- the
repository of the system to test, or the folder above it -- and ask:

```
Which flows of this repository should we cover with end-to-end tests?
```

The request can also say which code (a path), what "most critical" means for
you ("anything related to reservations"), and how many flows go in a batch.
Without that it reads the code in the current directory, takes the system's
core transaction and the places where the logic is densest as what matters, and
makes batches of five.

**2. Correct the list.** It reads the code -- entry points, the core entity and
every place its status changes, queued and scheduled work, what the system
talks to -- and answers with a list and nothing else: one line per flow, the
core transaction first, grouped into batches that share code and a theme.
Nothing has been written yet. Add, drop, merge, split or reorder until the list
is the one you want. There is no target count: a small service may have eight
flows worth covering and a large one fifty.

**3. Get the kit.** On your confirmation it writes four files to
`e2e/<name>/prompts/`, where `<name>` is the repository's name:

| File | What a session does with it |
| --- | --- |
| `01-setup-base.md` | Once: builds the foundation -- the local stack, the Ronsel project, the fakes of what the system calls, one flow that passes, the README. |
| `02-implement-batch.md` | Once per batch, or per flow: implements those flows and keeps a record of how each was verified. |
| `03-audit-batch.md` | After each batch, in a fresh session: checks what was reported as finished against what is on disk. |
| `flow-catalogue.md` | Read by all three: every confirmed flow with its entry points, the scenarios to cover, the code to read and what to watch for, and the table of progress. |

Before it reports, it runs its own checker over the kit: no template slot left
unfilled, a progress table that agrees with the entries, and every file and
function the kit cites looked up in the code.

**4. Carry it out, one fresh session at a time.** The catalogue's "How to use"
table has the exact prompt for each:

```
Read e2e/<name>/prompts/01-setup-base.md and carry it out.
Read e2e/<name>/prompts/02-implement-batch.md and carry it out for batch 1.
Read e2e/<name>/prompts/03-audit-batch.md and carry it out for batch 1.
```

A batch can also be done a flow per session (`... carry it out for flow 7`),
which is less likely to run out of context. The sessions do not commit: commit
`e2e/<name>/` yourself between them. They read a lot of code, run a stack and
run every flow many times, so give them the most capable model you have.

### What it needs

- An agent that can read the repository and run commands in it.
- `python3` on the `PATH`, for the checker. It uses the standard library only.
- For the sessions that carry the kit out: Node `>= 24` for Ronsel, and
  whatever the system under test needs to run on your machine.

## Working on a skill

Skills are plain files, so a change is a pull request like any other. To try
one as you edit it, load this folder as a plugin for a single session:

```bash
claude --plugin-dir ai
```

```bash
claude plugin validate .               # the marketplace, .claude-plugin/marketplace.json
claude plugin validate ai              # the plugin, and the skills it provides
npx jest tests/aiSkills.test.ts        # what CI checks: names, limits, the paths a skill cites
```

The validator's warning about a missing version is expected. Neither manifest
carries one: without it Claude Code takes the commit as the version, so a
change that lands on master reaches whoever updates the marketplace, and nobody
writes a number. For the same reason, do not run `gh skill publish` or
`claude plugin tag` here -- both create a tag, and tags in this repository
belong to the release.

A new skill is a new folder under `skills/`, named exactly as the `name` in its
`SKILL.md`, and a row in the table at the top of this page.
