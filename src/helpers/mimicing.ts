import * as paths from './paths';
import * as appLoader from './appLoader';
import * as httpServer from './httpServer';

/** How long a mimic is given to stop before the run ends without it. */
const STOP_TIMEOUT = 5000;

/** A mimic the run asked to start, whether or not it has finished starting. */
interface StartedMimic {
  code: any;
  config: Record<string, any>;
  starting: Promise<unknown>;
}

/** The mimics the current run started, for `stopAll`. */
const started = new Map<Record<string, any>, StartedMimic>();

/**
 * Where an application's mimic lives, accepting either extension so an
 * application still written in JavaScript keeps working.
 * @param {string} application
 * @returns {Promise<string|null>}
 */
const mimicFile = async (application) => {
  const appPath = await paths.contextDir(['applications', application]);
  return appLoader.resolveSourceFile(appPath, 'mimic');
};

/**
 * given a list of steps, search if all mimic'd applications have a mimic file
 * @param {*} steps 
 * @returns 
 */
export const validate = async (steps) => {
  // Ensure mimic'd applications are available to run. Values are from:
  // steps$.mimic.map(m => m.application)

  const uniqueMimicedApplications = [...new Set<string>(
    steps.map(step => (step.mimic||[]).map(m => m.application)).flat()
  )];
  
  // Validate that the applications' mimic files are available - using Promise.all for parallel execution
  try {
    const mimicFilePaths = await Promise.all(
      uniqueMimicedApplications.map(mimicFile)
    );

    // Check if all files exist
    for (let i = 0; i < mimicFilePaths.length; i++) {
      if (!mimicFilePaths[i]) {
        console.error(`Application "${uniqueMimicedApplications[i]}" has no mimic file`);
        return false;
      }
    }

    return true;
  } catch (error) {
    console.error(`Error validating mimic files: ${error.message}`);
    return false;
  }
};

export const load = async (steps) => {
  const result: Record<string, any> = {};

  // Ensure mimic'd applications are available to run. Values are from:
  // steps$.mimic.map(m => m.application)
  const uniqueMimicedApplications = [...new Set<string>(
    steps.map(step => (step.mimic||[]).map(m => m.application)).flat()
  )];

  try {
    // Get all mimic file paths in parallel
    const mimicFilePaths = await Promise.all(
      uniqueMimicedApplications.map(mimicFile)
    );

    // Process each file path and load the required modules
    for (let i = 0; i < uniqueMimicedApplications.length; i++) {
      const application = uniqueMimicedApplications[i];
      const mimicFilePath = mimicFilePaths[i];

      if (!mimicFilePath) {
        console.error(`Application "${application}" has no mimic file`);
        process.exit(1);
      }
      else {
        result[application] = appLoader.load(mimicFilePath);
      }
    }
    
    return result;
  } catch (error) {
    console.error(`Error loading mimic files: ${error.message}`);
    process.exit(1);
  }
};

export const startStep = (mimicdApplications, step, flow) => {
  const { mimic } = step;

  if (mimic?.length) {
    flow.reporter.mimicStart();
  }

  // Start the mimic'd applications, using promises
  return Promise.all((mimic || []).map(m => {
    flow.reporter.mimicStart(m);

    const code = mimicdApplications[m.application];
    const config = { flow, ...m };

    const starting = (async () => code.start(config))();

    // Noted without waiting for it, so one that fails half way is stopped too.
    // The key is the step's own entry: a step that is tried again starts the
    // same mimic again, and there is still only one to stop
    started.set(m, { code, config, starting });

    return starting;
  }));
};

/** Ask one mimic to stop, without letting it fail or hold the run. */
const stopOne = async ({ code, config, starting }: StartedMimic) => {
  const stop = async () => {
    // The step fails as soon as one of its mimics does, so another may still
    // be on its way to opening a server: there is nothing to stop until then
    await Promise.allSettled([starting]);

    // Optional: a mimic that opens nothing has nothing to stop
    if (typeof code?.stop === 'function') { await code.stop(config); }
  };

  let timer: NodeJS.Timeout | undefined;

  try {
    await Promise.race([
      stop(),
      new Promise((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`it took more than ${STOP_TIMEOUT} ms`)), STOP_TIMEOUT);
      })
    ]);
  }
  catch (error) {
    console.error(`Could not stop the mimic of "${config.application}":`, error);
  }
  finally {
    clearTimeout(timer);
  }
};

/**
 * Stop every mimic the run started.
 *
 * A mimic belongs to the run that declared it. Left open it would go on
 * answering whoever reached its port, and the next flow mimicking the same
 * application would be handed it back, with the callback -- and the reporter
 * -- of a run that is over.
 *
 * Each mimic's own `stop` goes first, since a mimic may have opened something
 * this package knows nothing about. The servers opened with `httpServer` are
 * closed whatever it did.
 *
 * Never throws, for the same reason as the runner's `tester.shutdown`.
 */
export const stopAll = async () => {
  const mimics = [...started.values()];
  started.clear();

  await Promise.all(mimics.map(stopOne));
  await httpServer.stopAll();
};
