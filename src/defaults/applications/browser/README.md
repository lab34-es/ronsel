# browser

A browser example that runs entirely on your own machine. It serves a small
sign-in page on localhost and drives it with [Playwright](https://playwright.dev),
so it needs no internet and no account anywhere.

It does need the browsers, which are a separate download:

```bash
npx playwright install chromium
```

## What you can practice with it

- **Driving a browser** — `goto`, `waitForSelector` and a page that behaves
  like a real single-page app.
- **Getting values out of a browser** — the three methods that bring
  something back, side by side in one script.
- **Keeping what you found** — a browser step remembers nothing on its own;
  the flow's `memory` mapping decides.
- **Seeing what happened** — a screenshot the script takes on purpose, and
  the pictures, video, gif and DevTools recording a flow can ask for without
  touching the script.

| Method | Reads | Example |
|-|-|-|
| `scrape` | What is on the page | The heading |
| `cookies` | The cookie jar of the context | `demo_session` |
| `storage` | Local or session storage of the origin | `access_token` |

The page is built so that only the heading is visible: the session cookie and
the bearer token are exactly the kind of value that cannot be scraped, which
is why the other two methods exist.

## Seeing what the browser did

Two different things, asked for in two different places.

**Evidence of a moment** is a step of the browser script. `playwright.signIn.yaml`
takes one as soon as the page is signed in:

```yaml
- method: screenshot
  parameters:
    name: Signed in
```

| Parameter | What it does |
|-|-|
| `name` | What the picture is called in the report. `Screenshot` if left out. |
| `fullPage` | The whole page, not just what fits in the window. |
| `selector` | Only this element. |
| `type` | `png` (the default) or `jpeg`. |
| `quality` | 0 to 100, for `jpeg`. |

**A way of watching a test** is a property of the flow. Nothing in the script
changes: the flow says how its browser steps are to be observed.

```yaml
---
title: Checkout
screenshot: on-failure
video: on
---
```

| Key | `on` | `on-failure` |
|-|-|-|
| `screenshot` | The page as the script left it, and as it was when it broke | The same pictures, kept only if the step failed |
| `video` | One `.webm` for each browser step | Kept only if the step failed |
| `gif` | One `.gif` for each browser step: an image, so it plays wherever an image shows | Made only if the step failed |
| `devtools` | One `.webm` of the browser's DevTools for each browser step: what the page asked the network for, or logged, while the script ran | Kept only if the step failed |

A step failed if its script broke **or** its `test:` did not hold, so
`on-failure` also keeps the recording of a page that loaded perfectly and
said the wrong thing.

The same four keys can be set, most specific first:

1. in the `options` an application passes to `playwright.run`,
2. on one ` ```step ` block — this step filmed, or this one not,
3. in the frontmatter of the flow — the normal place,
4. in the application's env file, as `PLAYWRIGHT_SCREENSHOT`,
   `PLAYWRIGHT_VIDEO`, `PLAYWRIGHT_GIF` and `PLAYWRIGHT_DEVTOOLS` — so
   `ci.env` can record what `local.env` does not.

Everything lands in the folder of the test run, under `attachments/`, and
shows under its step while the run is still going, in the run's page
afterwards and in its `report.html`.

`video` needs the ffmpeg Playwright ships as a separate download
(`npx playwright install ffmpeg`); without it the step still runs, and says
so once. `gif` needs nothing.

### The DevTools of a step

`devtools` is a film of its own, kept next to the video of the page and never
part of it: the two are drawn on different surfaces. It shows one panel, the
network unless something says otherwise:

```yaml
---
title: Checkout
video: on
devtools: on-failure
devtoolsPanel: console
---
```

`devtoolsPanel` is one of `elements`, `console`, `sources`, `network`,
`performance`, `memory` and `application`, and is read from the same four
places — as `PLAYWRIGHT_DEVTOOLS_PANEL` in the env file. A name that is not a
panel fails the step before a browser is opened.

Four things are worth knowing about it:

- **Chromium only.** A script that runs on `firefox` or `webkit` is browsed as
  ever, and says once that no DevTools video is kept.
- **A headless script is run in the full Chromium.** DevTools comes with the
  browser, and the lighter one Playwright uses for `headless: true` has none.
  If only that one is installed, `npx playwright install chromium` brings the
  other.
- **It never costs the step its browser.** A browser that will not open with
  its DevTools is opened the way the script asked, and the step runs without
  the film; why is said once.
- **It is decided when the browser opens.** In a session the browser is
  opened by the first step and used by the rest, so it is opened with
  DevTools when any step of the flow asks for it. A session left open by an
  earlier flow that never asked cannot be given them, and says so.

Like `video`, it is encoded with Playwright's ffmpeg.

## Methods

| Method | Description |
|-|-|
| `signIn` | Signs in and brings back the page, the cookie and the token. |
| `whoami` | Answers whether a token is the one the browser was given. |

`whoami` is what makes the example a proof rather than a demonstration: it
compares the token it is passed with the one the site issued, so it only
answers `200` if the value really travelled out of local storage, into the
flow memory and back out into a later step's parameters.

## The flow

`flows/examples/04-browser-and-scraping.md` runs both, end to end.
