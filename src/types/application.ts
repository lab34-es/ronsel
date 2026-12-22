/**
 * The types an application is written against.
 *
 * An application is user code living in the context directory, not in this
 * package, so these are the contract between the two: what the runner hands a
 * method, and what it expects back.
 *
 *   import { applications, httpClient } from 'ronsel';
 *   import type { Context, Parameters, Flow, MethodResult } from 'ronsel';
 *
 *   export const search = applications.handler([
 *     (ctx: Context, parameters: Parameters, flow: Flow): MethodResult =>
 *       httpClient.get(ctx, `/search/${parameters.query?.barcode}`)
 *   ], 'search');
 *
 * They are intentionally loose. Applications are transpiled, never type
 * checked, at run time (see helpers/appLoader), so the types exist to make the
 * editor useful rather than to police what a flow may do -- hence the index
 * signatures on the bags of data a flow carries around.
 */
import type { Collector } from '../helpers/attachments';

/**
 * How a capture is asked for: never, always, or only for a step that ends up
 * failing. `true` and `false` are `on` and `off`, which is what lets a flow
 * property be a plain checkbox.
 */
export type Capture = boolean | 'off' | 'on' | 'on-failure';

/** A JSON-ish value, as it travels through flow parameters, bodies and memory. */
export type Json =
  | string
  | number
  | boolean
  | null
  | undefined
  | Json[]
  | { [key: string]: Json };

/** The environment of an application, i.e. its `env/<environment>.env` file. */
export interface Environment {
  [key: string]: string;
}

/**
 * What a method is told about the application it belongs to, rebuilt for every
 * step from the selected environment.
 */
export interface Context {
  /** Application name, i.e. its folder. */
  name: string;
  /** Absolute path of the application folder. */
  path: string;
  /** Parsed contents of the environment file the flow runs against. */
  env: Environment;
  /** Where a helper reports what it did, so the run log and the UI show it. */
  reporter?: Reporter;
  /** Id of the step being run, so what a helper reports is attached to it. */
  stepId?: string;
  /** Optional case, used to pick `<KEY>_<case>` overrides out of the env. */
  case?: string;
  /**
   * Who is acting in the step, i.e. the `session` of the flow step.
   *
   * `playwright.run` reads it: a method only has to hand it its context for
   * the step to browse in the session the flow named. `false` asks for a
   * throw-away browser even when the yaml file names a session.
   *
   * `httpClient` reads it too, for an application that keeps cookies: it
   * names the cookie jar the step's requests go through, so two users of one
   * flow stay apart. A step without one uses the application's default jar,
   * and `false` sends no cookie and keeps none.
   */
  session?: string | false;
  /**
   * Whether this step is the last one that needs the session: the browser is
   * closed, and the cookies the application kept under that name forgotten.
   */
  closeSession?: boolean;
  /**
   * Where the step keeps what it leaves to be looked at: screenshots and
   * recordings, shown in the report as soon as each one exists.
   *
   * `playwright.run` uses it on its own. A method that has a picture of its
   * own to show can too: `ctx.attachments?.add({ name, file })` takes a
   * .png, .jpg, .gif or .webm in.
   */
  attachments?: Collector;
  /**
   * What the step was asked to capture, for `playwright.run` to read: the
   * step's own `screenshot`, `video`, `gif` and `devtools`, or the flow's
   * when the step says nothing.
   */
  screenshot?: Capture;
  video?: Capture;
  gif?: Capture;
  devtools?: Capture;
  /** Which panel of DevTools is filmed: `network` unless something says otherwise. */
  devtoolsPanel?: string;
  /**
   * Whether any step of the flow asks for `devtools`. A browser gets its
   * DevTools when it is opened, so the step that opens a session's browser
   * has to know what the steps after it will want.
   */
  devtoolsWanted?: boolean;
  [key: string]: unknown;
}

/**
 * The `parameters` of a step, as written in the flow file. The named bags are
 * the conventional ones, but a flow may pass anything, and what is inside them
 * is whatever the flow author wrote -- hence `any` rather than a shape this
 * package cannot know.
 */
export interface Parameters {
  body?: any;
  query?: any;
  params?: any;
  path?: any;
  headers?: any;
  [key: string]: any;
}

/** One step of a flow, after the runner has given it an id. */
export interface Step {
  id: string;
  application?: string;
  method?: string;
  parameters?: Parameters;
  test?: Record<string, any>;
  retry?: { times: number; delay?: number };
  mimic?: Array<Record<string, any>>;
  /**
   * What this step keeps in the flow memory, as `key: "{{ template }}"`.
   * Resolved once the step has run, against its own response (`body`,
   * `status`, `headers`), the steps so far and the memory as it stands.
   */
  memory?: Record<string, any>;
  /**
   * Who is acting in the step: the browser session it browses in, kept open
   * between steps, and the cookie jar its HTTP requests go through.
   */
  session?: string | false;
  /** End that session once this step is done with it: close the browser, forget the cookies. */
  closeSession?: boolean;
  /**
   * What a browser step captures, when it should differ from what the flow's
   * frontmatter says: a picture of the page, a video of the script, a gif of
   * it, a video of the browser's DevTools. `off`, `on` or `on-failure`.
   */
  screenshot?: Capture;
  video?: Capture;
  gif?: Capture;
  devtools?: Capture;
  /**
   * The panel of DevTools that `devtools` films: `elements`, `console`,
   * `sources`, `network` (the default), `performance`, `memory` or
   * `application`.
   */
  devtoolsPanel?: string;
  [key: string]: any;
}

/**
 * The flow being run. A method reads `memory` to reuse what earlier steps
 * produced, and writes to it through the fourth element of its result.
 */
export interface Flow {
  name?: string;
  steps: Step[];
  memory: Record<string, any>;
  reporter: Reporter;
  environment?: string;
  [key: string]: any;
}

/** Whatever is currently reporting the run: the CLI, the UI, or both. */
export interface Reporter {
  [key: string]: any;
}

/**
 * What a method returns: response headers, HTTP status, body, and the values
 * to merge into the flow memory. The helpers (`httpClient`, `pgClient`,
 * `playwright`) already return this shape.
 */
export type MethodResult =
  | [Record<string, any>, number, any, Record<string, any>?]
  | Promise<[Record<string, any>, number, any, Record<string, any>?]>;

/** One entry of the array passed to `applications.handler`. */
export type MethodStep = (ctx: Context, parameters: Parameters, flow: Flow) => any;

/** A method, as `applications.handler` returns it. */
export type Method = (ctx: Context | 'describe', parameters?: Parameters, flow?: Flow) => any;

/**
 * The configuration of a mimic'd application, i.e. one entry of a step's
 * `mimic` list, plus the flow it belongs to.
 */
export interface MimicConfig {
  application: string;
  url?: string;
  port?: number;
  /**
   * The address `httpServer.start` listens on. 127.0.0.1 unless it is given:
   * a system under test running in a container or on another machine needs a
   * wider one, such as 0.0.0.0, which anybody on the network can reach too.
   */
  host?: string;
  conditions?: Record<string, any>;
  flow: Flow;
  [key: string]: any;
}
