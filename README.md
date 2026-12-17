<div align="center">

# ronsel

**Trigger, understand and test E2E flows and behaviours.**

[![CI](https://github.com/lab34-es/ronsel/actions/workflows/ci.yml/badge.svg)](https://github.com/lab34-es/ronsel/actions/workflows/ci.yml)
[![Coverage](https://raw.githubusercontent.com/lab34-es/ronsel/badges/coverage.svg)](https://github.com/lab34-es/ronsel/actions/workflows/ci.yml)
[![CodeQL](https://raw.githubusercontent.com/lab34-es/ronsel/badges/codeql.svg)](https://github.com/lab34-es/ronsel/security/code-scanning)
[![npm](https://img.shields.io/npm/v/ronsel)](https://www.npmjs.com/package/ronsel)
[![license](https://img.shields.io/npm/l/ronsel)](https://www.npmjs.com/package/ronsel)

<p align="center">
  <a href="https://ronsel.lab34.es/docs/">Documentation</a> ·
  <a href="https://ronsel.lab34.es/docs/quick-start/">Quick start</a> ·
  <a href="https://ronsel.lab34.es/">Website</a> ·
  <a href="https://github.com/lab34-es/ronsel/issues">Issues</a>
</p>

<a href=".github/videos/create-flow.mp4">
  <img src=".github/videos/create-flow.webp" alt="Creating a Coffee checkout flow with Codex in Ronsel, running the generated E2E test, and using a screenshot and browser recording to trace a missing €4 pickup discount." width="900">
</a>

[Watch the walkthrough (MP4)](.github/videos/create-flow.mp4) · [Read the coffee checkout flow](.github/videos/coffee-checkout.md)

</div>

---

Ronsel is a tool for testing end-to-end flows and behaviours across the systems
you actually run: HTTP APIs, MQTT topics, Kafka events, PostgreSQL and MySQL
databases and web applications. You can run flow from the web UI while you are writing
it, from the CLI on your machine, and unattended in your CI/CD pipelines.

## Table of contents

- [How flows work](#how-flows-work)
- [Building blocs](#building-blocs)
- [Screenshots](#screenshots)
- [Features](#features)
- [Install](#install)
- [Usage](#usage)
  - [Where it listens, and what it opens](#where-it-listens-and-what-it-opens)
  - [In VS Code](#in-vs-code)
  - [With a coding agent](#with-a-coding-agent)
- [Documentation](#documentation)
- [Development](#development)
  - [Quality gates](#quality-gates)
  - [Ronsel tests itself](#ronsel-tests-itself)
  - [Dependency pinning](#dependency-pinning)
- [License](#license)

## How flows work

A flow is a **Markdown document**. You write whatever you want — headings,
prose, notes — and mark the executable parts as ` ```step ` code blocks. Run
it, and the request, response, assertions and timings of each step appear right
below the block that produced them. Like in Python notebooks.

````markdown
---
title: Fraud detection
description: Fraud must be detected when the customer is flagged
---

# Fraud detection

The invoice endpoint must refuse to answer for a flagged customer.

```step
application: "accounting"
method: "getInvoice"
parameters:
  params:
    customerId: "{{ randomInt0_100 }}"
mimic:
  - application: "fraud"
    url: "/fraud-detection"
test:
  status: 404
  body:
    error:
      code: "ACCOUNTING_FRAUD_DETECTED"
```
````

To add a diagram, type `/mermaid` in the Document view or write a fenced
`mermaid` block in the flow. Diagrams render in the editor and saved test
runs without adding executable steps. Click a diagram in the editor to
change its source.

````markdown
```mermaid
flowchart LR
  A[Request invoice] --> B{Customer flagged?}
  B -->|Yes| C[Return 404]
  B -->|No| D[Return invoice]
```
````

## Building blocs

Anyone on the team can add a step to a flow without knowing the YAML syntax.
In **Document** view, type `/step` on a new line and press **Enter** to
browse the available applications and methods. If you already know what
you want, type `/step calculator add` to narrow the list in one go.

Select **add** from **calculator** and press **Enter**. Ronsel inserts the
whole step, including the required fields, and puts the cursor in the first
one. Here’s the step with `a` and `b` filled in.

````markdown
```step
application: calculator
method: add
parameters:
  body:
    a: 2
    b: 40
```
````

Click **Run** to see `42` below the step. The example calculator works
offline. To add another step, press **↓** on the last line to move out of
the block, then type `/step` again.

## Screenshots

| Home | Folder |
| --- | --- |
| [![Home](.github/screenshots/home.webp)](.github/screenshots/home.webp) | [![A folder as a table](.github/screenshots/folder.webp)](.github/screenshots/folder.webp) |

## Features

- **Flows as Markdown.** Documentation and executable steps in the same file,
  versioned in your own git repository.
- **Notebook-style web UI.** Live status per flow, folder views you can sort and
  filter, and per-step execution details.
- **Runs from VS Code.** A play button on every flow, a check or a cross on every
  step, and every execution in a panel next to the terminal -- for the flows of
  the repository you are in, or of another one.
- **Write flows with a coding agent.** Ask Claude Code or Codex in the
  **AI agents** sidebar to create, edit or validate a flow.
- **Plan a suite with a coding agent.** A skill for Claude Code and other agents
  reads your codebase, lists the flows most worth covering, and writes the
  prompts that build the suite batch by batch.
- **Assertions built in.** Assert status and body, including JavaScript
  expressions, and reuse the same flows in CI/CD through the CLI.
- **Mimic dependencies.** Fake what a dependency answers so failure scenarios
  can be reproduced locally.
- **Multi-protocol.** HTTP APIs, MQTT and Kafka (publishing, and asserting on
  what arrives asynchronously, out of band — Avro included, through a schema
  registry), PostgreSQL, MySQL and browser automation via Playwright.
- **Random data on every run.** A large set of replacers for ids, dates and
  fake data.
- **Secrets stay out of the repo.** One env file per application per
  environment, kept in your context folder — MQTT and Kafka listeners included,
  which take their broker and credentials from an application's env file. An environment exists as soon as
  one application declares it, and a run only asks for the files of the
  applications its flow actually uses.
- **Onboarding in one paste.** Export whichever applications, environments and
  variables a teammate needs as a single YAML document; importing it creates
  the env files they are missing and fills in the rest.
- **Batteries included.** Example applications and flows are seeded on the
  first run in an empty folder — MQTT and Kafka ones among them, which need a
  local broker (one `docker run` each, in the flows themselves).

## Install

Requires Node.js `>= 24.0.0` (the current active LTS line).

```bash
npx ronsel start   # in an empty folder, where the flows should live
```

That turns the folder into a project: a context with the example flows and
applications -- those because the folder was empty -- and a `package.json` that
depends on ronsel and carries the command as a script. From then on -- for you, and for anybody who clones the
folder -- the whole thing is:

```bash
npm install
npm run ronsel
```

Nothing has to be installed globally. If you would rather have it on the PATH:

```bash
npm install -g ronsel
```

Browser automation needs one extra download: Playwright ships with the package
but the browsers it drives do not. `ronsel start` looks for them, offers to
fetch them and does it in the background, so there is usually nothing to do
here. To take the question out of it, or to do it by hand later:

```bash
ronsel start --install-browsers     # chromium, without asking
ronsel start --install-browsers all # the three of them
npx playwright install chromium     # or by hand, whenever
npx playwright install              # ... all three
```

See [Quick start](https://ronsel.lab34.es/docs/quick-start/) for the first-run
walkthrough.

## Usage

Use `npx ronsel` in place of `ronsel` below when using a local installation.

```bash
ronsel start                                     # make this folder a ronsel project, and start
ronsel                                           # web UI, and the browser opened on it
ronsel --context ~/my-flows                      # ... on another folder
ronsel --port 4000                               # start looking for a free port there
ronsel --host                                    # let the rest of the network in (read on)
ronsel --no-open                                 # start it, leave the browser alone
ronsel --file flows/my-flow.md --env production  # run a flow headlessly
ronsel --view smoke-tests --env production       # run every flow a saved view matches
ronsel --import-env env.yaml --view smoke --env uat  # load the env variables, then run
ronsel --capabilities                            # list available applications and methods
ronsel --capabilities --json                     # index of implemented methods
ronsel --capabilities calculator --json          # inputs, outputs, memory and examples
ronsel --validate flows/examples/01-welcome.md   # check a flow without executing its steps
ronsel --authoring-guide                         # print the guide supplied to agents
ronsel --version                                 # print the installed version
ronsel --help
```

`ronsel start` is the first command: it furnishes the folder, writes the
`package.json` that pins this version and carries `npm run ronsel`, runs
`npm install` and then starts the UI. The example flows and applications are
copied in only when the folder was empty; a folder that already holds anything
gets `flows/`, `applications/`, the generated `tsconfig.json` and the project
files, and no examples. It says which of the two happened. Everything it writes
is additive -- an existing `package.json` keeps its formatting and every key it
had, and the examples, once in, are never restored. `--no-install` writes the
files and leaves the install to somebody else.

It also looks for Playwright's browsers, which are not part of `npm install`,
and offers to download the one the examples use. The download runs in the
background — the UI does not wait for it, and its output goes to
`logs/playwright-install.log` in the context — and a "no" is remembered in
`config/browsers.json` so the question is asked once. `--install-browsers`
answers yes in advance (and undoes a remembered no), `--no-install-browsers`
answers no for this run, and a run with nobody at the terminal is never asked.

Told nothing to run, `ronsel` starts the web UI. Everything it reads and
writes — flows, applications, environments, test runs — lives in one folder,
the *context*: either the one `--context` names, or the directory the command
was run from, which it asks about before settling on it. An empty directory is
furnished with the example flows and applications on that first start; a
directory with anything already in it is served exactly as it is.

#### Where it listens, and what it opens

The UI is served on the first free port from 3001 up, so a second context in
another terminal starts next to the first one instead of failing. `--port` (or
`PORT`) moves the starting point; the port it settles on is printed as one
copyable line, always — it is never chosen in silence. Nothing of that is in
the bundle: the UI talks to whatever origin served it, so the port can move
freely.

The default browser is opened on that URL, unless `--no-open` says otherwise,
or `CI` is set, or nobody is watching the terminal.

It listens on `127.0.0.1`, so only this machine can reach it. `--host` opens it
to the network on purpose — bare for every interface, or with an address for
one of them — and says so at start. `HOST` does the same.

A network listener generates a fresh 256-bit access token for that process and
includes it in the fragment of the printed URL, which is not sent in the page
request. The UI keeps it in that origin's browser-tab storage, removes it from
the visible URL, and uses it for API and socket requests. Treat the printed URL
as a credential: anyone who has it can edit application source, run flows and
read the context's environment values. A direct API client sends the token as
`Authorization: Bearer <token>`; privileged requests without it are rejected.
Loopback keeps the existing token-free workflow.

```bash
ronsel --port 4000        # 4000, or the next free one after it
PORT=4000 ronsel          # the same thing
ronsel --host             # every interface, with a token in the printed URL
ronsel --host 192.168.1.20  # that one
ronsel --no-open          # no browser
```

A `--view` is an scopped list of flows that matches criterias you specify via the UI.
You can get the exact cli command to run scopped filters via the UI.

`--import-env` takes the YAML the *Environment variables* screen exports and
writes it into this context's env files before anything runs — which is how a
pipeline carries its credentials as one file next to the command instead of a
folder of env files nobody can commit. Add `--dry-run` to see what it would
write without writing it.

Full reference: [Test runs](https://ronsel.lab34.es/docs/test-runs/) and
[Command line](https://ronsel.lab34.es/docs/cli/).

### In VS Code

The extension in [`editors/vscode`](editors/vscode) shows flows the way VS Code
shows tests. Every flows folder of the workspace -- any folder with `flows/` and
`applications/`, as `ronsel start` makes it -- is in the **Testing** view, and
each open flow gets a run button in its gutter and in the editor's title bar.
When it runs, every ` ```step ` block gets its check or its cross, a failed
assertion opens with what was expected next to what came, and the output lands
in **Test Results**. Every run, wherever it was started from, is listed in the
**Ronsel** panel next to the terminal. The environment is picked in the status
bar; steps that ask for a value ask in an input box; *Debug Flow* runs with the
debugger attached.

<a href=".github/screenshots/vscode-run.webp">
  <img src=".github/screenshots/vscode-run.webp" alt="A flow run in VS Code: a check on the step that passed, a cross and the expected value on the one that failed, the Testing view on the left and the run in the Ronsel panel" width="900">
</a>

Flows kept in a repository of their own can be run from any other one: add
their folder with **Ronsel: Add Flows Folder...** (the `ronsel.contexts`
setting) and they show up next to the workspace's.

| Flows of another repository | A step asking for a value | Debug Flow |
| --- | --- | --- |
| [![The flows of another repository in the Testing view, next to the workspace's, and a run of one of them](.github/screenshots/vscode-contexts.webp)](.github/screenshots/vscode-contexts.webp) | [![A step of a running flow asking for a barcode in an input box](.github/screenshots/vscode-input.webp)](.github/screenshots/vscode-input.webp) | [![A flow run under the debugger, stopped on a breakpoint in an application's code](.github/screenshots/vscode-debug.webp)](.github/screenshots/vscode-debug.webp) |

It runs the ronsel each flows folder depends on, as `ronsel --ipc`: the run
reports every step to the editor over the process's IPC channel, and is
recorded in `test-runs` like any other. Each release attaches the extension's
`.vsix` to its [GitHub release](https://github.com/lab34-es/ronsel/releases);
install it with **Extensions: Install from VSIX...**.

### With a coding agent

Open **AI agents** in the sidebar and choose an installed Claude Code or
Codex CLI. For example, ask “Add an assertion for the total in
@flows/checkout.md and validate the flow.” The agent works in the current
project with the permissions you select.

Ronsel supplies the [flow authoring guide](ai/skills/ronsel-flow-authoring/references/authoring.md)
when a conversation starts and again when the guide changes. The sidebar
substitutes the absolute paths to its own Node executable and CLI for
`npx ronsel` so sessions use the running installation. Agents can look
up the project's methods on demand. Validation checks Markdown steps and
method references without running the flow. It loads the project's application
modules to discover methods, so use it in trusted projects.

Outside the sidebar, install the `ronsel-flow-authoring` skill for the same guide.

[`ai/`](ai) holds skills for coding agents: instructions an agent loads when a
task calls for them. `ronsel-e2e-plan` is for the day a system has no
end-to-end suite yet. It reads the code, lists the flows most worth covering --
whatever is tied to the system's core transaction, or where the logic is
densest -- and waits for you to correct the list. Then it writes a kit of
prompts to `e2e/<name>/prompts/`: one that builds the foundation, one that
implements a batch of flows, one that audits a batch in a fresh session, and
the catalogue of flows they all work from.

In Claude Code:

```bash
claude plugin install ronsel --marketplace lab34-es/ronsel
```

and then ask which flows of the repository to cover with end-to-end tests, or
call it by name: `/ronsel:ronsel-e2e-plan`. [`ai/README.md`](ai/README.md) has
the install for other agents and what each step looks like.

## Documentation

The whole documentation is at **[ronsel.lab34.es/docs](https://ronsel.lab34.es/docs/)**,
and the **Help** button in the app opens it. It is written and published from
its own repository, [lab34-es/ronsel-website](https://github.com/lab34-es/ronsel-website) —
corrections and new articles go there.

## Development

The package is written in TypeScript and published as CommonJS: `src/` compiles
into `dist/`, which is what `npm publish` ships, together with the type
declarations. The web UI (`frontend/`) is TypeScript too (react/mui/joy)

```bash
npm install              # CLI, API and helpers
npm run install:frontend # web UI

npm run dev              # API on :3001 + web UI on :3000, both live-reloading
                         # open http://localhost:3000 (:3001 redirects there)
                         # PORT=3005 npm run dev moves the API and the proxy
npm run dev:api          # API only, restarted on change (tsx, no build step)
npm run frontend         # web UI only, Vite dev server with HMR on :3000

npm run build            # compile src/ -> dist/ and copy the bundled examples
npm run typecheck        # tsc over src/ and tests/, no emit
npm run lint             # eslint + typescript-eslint
npm test                 # jest
npm run test:coverage    # jest with the coverage gate
npm run coverage:badge   # refresh .github/badges/coverage.svg
npm run audit:ci         # fail if any critical advisory is present
npm run e2e              # ronsel runs its own flows (build first)
```

The frontend has its own config: `npm run lint|typecheck|build --prefix frontend`,
and so has the VS Code extension: `npm run lint|typecheck|test|package --prefix editors/vscode`.

### Quality gates

Every pull request, and every push to `master`, runs
[`.github/workflows/ci.yml`](.github/workflows/ci.yml). A change cannot land
unless all of it passes:

| Gate | What it checks |
| --- | --- |
| Lint | `eslint` over `src/`, `tests/` and `frontend/src/`, clean |
| Types | `tsc --noEmit` for the package and for the frontend, clean |
| Coverage | statements, branches, functions and lines of `src/` all **above 80%** |
| Audit | `npm audit` finds **no critical** advisory in any of the three package trees |
| Build | `dist/` compiles and `node dist/cli.js --help` runs; the frontend builds |
| Extension | the VS Code extension lints, type checks, passes its tests and packages |
| Own flows | ronsel runs the view `cicd-pr-ronsel` of [`e2e/views.yaml`](e2e/views.yaml) against its own compiled CLI and API, and every flow passes |

The threshold lives in [`jest.config.js`](jest.config.js) (`coverageThreshold`),
so the number is defined once and CI simply runs `npm run test:coverage`.
Coverage is collected from *all* of `src/`, not only the files a test happens to
import. The release runs on the same gates: the `release` and `publish` jobs of
[`.github/workflows/ci.yml`](.github/workflows/ci.yml) depend on all of them,
so nothing ships from a red master.

### Ronsel tests itself

[`e2e/`](e2e/) is a context like any other -- applications, flows and a
`views.yaml` -- except that the applications under test are ronsel's own
command line and HTTP API. `ronsel-cli` spawns `dist/cli.js` the way a person
or a pipeline runs it and brings back the exit code and the output;
`ronsel-api` sends requests to a running `dist/api.js`. The flows under
`e2e/flows/cicd-pr` assert on what comes back: the version, the refusals, a
flow run from the command line, the catalogue the UI reads, a document saved
and run through the API, and a failing flow recorded as failed.

`npm run e2e` starts the API on an empty scratch folder, which ronsel
furnishes with its bundled examples on first start, runs the view with the
CLI and exits with the view's result. It reads `dist/`, so `npm run build`
comes first. A new flow joins the gate by living under `e2e/flows/cicd-pr`;
another view of `e2e/views.yaml` runs with `npm run e2e -- --view <name>`.

### Dependency pinning

Every dependency is recorded as an exact version, with no `^` or `~` range, in
all three package trees. `.npmrc` sets `save-exact=true` so `npm install <pkg>`
keeps it that way. Upgrades are deliberate, reviewable commits rather than
something that drifts in on a fresh install.

## License

[MIT](LICENSE.md) © [Lab34](https://lab34.es)
