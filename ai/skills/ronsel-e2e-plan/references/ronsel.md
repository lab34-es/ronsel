# Ronsel, for whoever writes the setup prompt

Ronsel is a CLI and web UI that runs end-to-end flows written as Markdown. This file says where to read about it and which questions to settle for the system at hand. It was written against Ronsel 3.0.0. When `npm view ronsel version` still answers 3.0.x, take "What it is, in short" as read and spend the time on the fit questions. When it answers something newer, read what changed since (`CHANGELOG.md` in the source) before stating anything from this file as fact in a prompt.

## Where it is

- **Documentation:** https://ronsel.lab34.es/docs/.
- **Source:** `https://github.com/lab34-es/ronsel`. `src/index.ts` lists the helpers an application can import; `src/helpers/` holds them. The files that answer most fit questions:

  | Question | File under `src/helpers/` |
  |---|---|
  | How an application is loaded, and what it may import | `appLoader.ts` |
  | What `applications.handler` does with validators and with what a method returns | `applications.ts` |
  | How a step runs: templating, memory, `retry`, `mimic`, `session` | `runner/v1.ts` |
  | What a `test:` block compares, and what `$expr` sees | `runner/tester.ts` |
  | How a fake is opened, on which port, and what it keeps of the requests it got | `httpServer.ts`, `mimicing.ts` |
  | The command line and its exit codes | `cli.ts` |

- **Package:** `ronsel` on npm. `npm view ronsel version` gives the version a new suite will install. The installed package is what runs, and the documentation can lag behind it, so the package's own files settle a disagreement.

Topics worth reading before writing the setup prompt: `concepts`, `context`, `applications`, `step-blocks`, `tests`, `memory`, `environments`, `organizing`, `cli`. Add `playwright` when flows go through a browser, and `latent-applications` when they wait for messages on a broker.

## What it is, in short

- A project is a **context** folder: `applications/<name>/{index.ts, README.md, env/<environment>.env, mimic.ts}`, `flows/**/*.md`, saved views in `views.yaml`, `test-runs/`, and a `package.json`.
- A **flow** is a Markdown file whose `step` blocks are YAML: `application`, `method`, `parameters`, `test`, `memory`, `retry`, `mimic`, `session`.
- An **application** is a TypeScript module. Each method is wrapped in `applications.handler([...validators, fn], 'name')` and returns `[headers, status, body, memory]`. JSDoc on a method is what the UI and `--capabilities` show.
- A **mimic** is a fake of a dependency: `mimic.ts` in the faked application's folder, switched on by a step's `mimic` key. The system under test has to be pointed at it through its own configuration.
- **Headless runs:** `ronsel --context <dir> --file <flow> --env <environment>` for one flow, `--view <view>` for many. The exit code is 0 only when everything passed, and an HTML report lands in `test-runs/`. `--capabilities` lists every application with its methods.
- **Helpers in 3.0.0:** `httpClient` (with an optional cookie jar per step `session`), `pgClient`, `mysqlClient` (`query`, `connection`, `transaction`, `file`), `kafkaClient`, `mqttClient`, `playwright`, `httpServer` for mimics, `validate`, `replacer`, `inputs`, and `express` re-exported. Read `src/index.ts` or the package's type definitions for the current list.
- One flow runs at a time, and a running UI is a Ronsel process too. Fakes on fixed ports therefore mean one Ronsel process at a time.
- `ronsel start` creates the project files and then starts the UI, which keeps running. A setup prompt that has a session run it should say so, or the session waits for a command that never returns and leaves a Ronsel process behind.

## Fit questions

Settle each of these for the system at hand. What you can settle by reading goes into the setup prompt as an established fact. What you cannot becomes a numbered spike that phase 1 has to prove before building on it.

1. **Data.** Is there a helper for every datastore the suite must seed and read? Where there is none, can application code import an npm driver from the context's own `package.json`?
2. **Login state.** How does it travel: a cookie (the cookie jar, and how a flow keeps two users apart), or a token kept in the flow memory?
3. **Fakes that refuse.** Can a mimic answer with the statuses the flows need (400, 500, a body with a field missing), and can two steps of one flow make the same dependency answer differently?
4. **What a fake received.** How does a flow assert on the request a fake was sent?
5. **Reaching the fakes.** The fakes open on the host. If the system under test runs in a container, it needs fixed ports and a host address it can resolve. Up to 3.2.0 `httpServer` listens on every interface; after it, on 127.0.0.1 only, unless the configuration the mimic hands it has a `host` (`0.0.0.0`, say), which a container on Linux or a system on another machine needs. A fake is stopped when the flow ends.
6. **Background work.** How will a flow drive queues and scheduled commands explicitly, so that a delay or a retry can be tested instead of waited for?
7. **Browser flows.** When the system has a UI worth covering, how do Playwright sessions fit, and do they share login state with HTTP steps?
8. **Dependencies that are not HTTP services.** An executable the system spawns, a file or folder it reads, an SDK with a fixed host. A mimic does not cover these: how is each one replaced (a stub on the `PATH`, a folder the stack points at, a setting), and how does a flow make it fail and see what it was given?
9. **Pushes, and state across steps.** When the system pushes over a socket or a broker, can an application keep a connection open from one step to a later one and hand over what arrived in between? Find out how long module state lives: a step, a flow, or the process.
10. **Requests that stay open, and waiting.** Long polling, streamed answers, work that finishes some time after the request. A step that waits for a state needs a timeout that fails it, so a flow goes red instead of hanging; check what `retry` offers before designing a wait.
11. **Restarting the system.** When a flow is about what survives a restart or a crash, can a step restart the system under test, and does the stack keep the data across it?
12. **Files as the datastore.** When state lives in files, the "data application" reads and writes a folder. Which folder does the stack give the system, so that the suite never touches a real one?

## Traps in `test:` blocks

Seen in suites written with 2.1 to 3.0. They are in the batch and audit templates because each one produced assertions that could not fail. Confirm them against the current version before relying on the wording.

- A `test` block is not templated. `{{ memory.x }}` written there is compared as literal text; assertions against earlier values use `$expr`, where `value`, `memory` and `flow` are in scope.
- An `$expr` that reads a memory key no step wrote can pass or fail for the wrong reason.
- A top-level `body:` whose expected value is falsy is skipped.

## When Ronsel lacks something

Work around it inside the suite's own applications when that is clean; a fake can open its own server with the `express` that `ronsel` exports, for instance. Do not tell a session to patch `node_modules` or to edit the Ronsel repository.

When the gap is large and other projects would hit it too, write a `00-<what>.md` prompt for a session in the Ronsel repository. Describe the need and what done looks like, leave the design to that session, and keep the project's name and details out of it: Ronsel's repository is public. The setup prompt then says to check the installed version for the capability and to use it when it is there.
