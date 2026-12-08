/**
 * A browser recording as a gif.
 *
 * A video is the faithful record, and the report plays it. A gif is the one
 * that travels: it is an image, so it shows -- and moves -- wherever an image
 * does, in a ticket, a chat or a README, with nothing to click.
 *
 * Playwright can hand over the frames of a page as it draws them, and that is
 * all this needs: no ffmpeg, which only writes `.webm`. The work is split in
 * two on purpose:
 *
 *   - **While the browser runs**, frames are only kept (`recorder`): a few a
 *     second, as the JPEGs they arrive as. That costs next to nothing, which
 *     matters because it happens on the thread that is driving the browser.
 *   - **Once the step is over**, they are turned into a gif (`encode`), and
 *     only if the gif is going to be kept -- a recording asked for
 *     `on-failure` is never encoded for a step that passed. Decoding and
 *     reducing each frame to 256 colours is the expensive part, so it gives
 *     the event loop back between frames: the run keeps answering while it
 *     is busy.
 *
 * A gif is a summary, not a measurement. It is smaller than the page, it
 * drops frames when there are too many, and a page that sat still for a
 * minute does not sit still for a minute in it.
 */
import fs from 'fs';
import createDebug from 'debug';

const debug = createDebug('ronsel:helpers:gif');

/** One frame as it arrived: a JPEG, and when. */
export interface Frame {
  data: Buffer;
  /** Milliseconds, on the clock the recorder was given */
  at: number;
}

/** What a recorder hands over when the recording stops. */
export interface Recording {
  frames: Frame[];
  /** When it stopped, on the same clock: how long the last frame was on screen */
  end: number;
}

/** No more than this many frames a second are kept. */
export const FRAMES_PER_SECOND = 5;

/** Nor more than this many in all; past it, every other one goes. */
export const MAX_FRAMES = 200;

/** A gif is at most this wide. Wider pages are scaled down by a whole factor. */
export const MAX_WIDTH = 640;

/** The longest one frame stays up, so a page that waited does not make the gif wait. */
export const MAX_DELAY = 2000;

/** The shortest: viewers take anything under this for "as fast as you can". */
export const MIN_DELAY = 20;

/** How long the last frame stays before the gif starts again. */
export const LAST_FRAME_DELAY = 1500;

/**
 * Keeps the frames of a recording while it is going.
 *
 * Playwright sends a frame whenever the page changed, which can be dozens a
 * second while something animates and none at all while it waits. Keeping
 * them all would hold hundreds of megabytes for a long step, so two limits
 * apply: a frame too close to the last one kept is passed over, and when
 * there are too many, every other one is dropped and the pace halves -- a
 * long recording gets coarser instead of bigger.
 *
 * The newest frame is always remembered, kept or not: the last thing the
 * page showed is the last frame of the gif, whatever the limits passed over.
 *
 * @param {Object} [options]
 * @param {number} [options.interval] - Milliseconds between two kept frames
 * @param {number} [options.limit] - How many frames at most
 * @param {Function} [options.now] - The clock, for a test to hold still
 */
export const recorder = ({
  interval = Math.round(1000 / FRAMES_PER_SECOND),
  limit = MAX_FRAMES,
  now = Date.now
}: { interval?: number; limit?: number; now?: () => number } = {}) => {
  let frames: Frame[] = [];
  let latest: Frame | null = null;
  let every = interval;

  /** Take a frame as it arrives. */
  const push = (data: Buffer) => {
    if (!data || !data.length) { return; }

    latest = { data, at: now() };

    const last = frames[frames.length - 1];
    if (last && latest.at - last.at < every) { return; }

    frames.push(latest);

    if (frames.length > limit) {
      frames = frames.filter((_frame, index) => index % 2 === 0);
      every *= 2;
    }
  };

  /** What was recorded, with the last thing seen as its last frame. */
  const take = (): Recording => {
    const taken = [...frames];

    if (latest && taken[taken.length - 1] !== latest) { taken.push(latest); }

    return { frames: taken, end: now() };
  };

  return {
    push,
    take,
    /** How many frames are kept so far */
    get count() { return frames.length; }
  };
};

/**
 * Make an image at most `maxWidth` wide, by averaging whole blocks of pixels.
 * A whole factor keeps it cheap and keeps text from smearing the way an
 * uneven one would.
 */
const shrink = (image: { width: number; height: number; data: Uint8Array }, maxWidth: number) => {
  const factor = Math.ceil(image.width / maxWidth);
  if (factor <= 1) { return image; }

  const width = Math.floor(image.width / factor);
  const height = Math.floor(image.height / factor);
  const data = new Uint8Array(width * height * 4);
  const area = factor * factor;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let red = 0;
      let green = 0;
      let blue = 0;

      for (let dy = 0; dy < factor; dy++) {
        let from = ((y * factor + dy) * image.width + x * factor) * 4;

        for (let dx = 0; dx < factor; dx++) {
          red += image.data[from];
          green += image.data[from + 1];
          blue += image.data[from + 2];
          from += 4;
        }
      }

      const to = (y * width + x) * 4;
      data[to] = red / area;
      data[to + 1] = green / area;
      data[to + 2] = blue / area;
      data[to + 3] = 255;
    }
  }

  return { width, height, data };
};

/** Let whatever else is waiting on the event loop have its turn. */
const breathe = () => new Promise<void>(resolve => setImmediate(resolve));

/**
 * Turn a recording into a gif.
 *
 * Every frame gets a palette of its own: a page goes from a white form to a
 * photograph in one click, and one palette for the whole recording would do
 * justice to neither. A frame that cannot be read, or that is not the size
 * of the first one -- the window was resized half way -- is left out rather
 * than allowed to spoil the rest.
 *
 * @param {Recording} recording
 * @param {Object} [options]
 * @param {number} [options.maxWidth]
 * @returns {Promise<Buffer>} The gif
 * @throws When there is not a single usable frame
 */
export const encode = async (
  { frames, end }: Recording,
  { maxWidth = MAX_WIDTH }: { maxWidth?: number } = {}
): Promise<Buffer> => {
  // Loaded when a gif is actually made: most runs never make one
  const { GIFEncoder, quantize, applyPalette } = require('gifenc');
  const jpeg = require('jpeg-js');

  const gif = GIFEncoder();

  let size: { width: number; height: number } | null = null;
  let written = 0;

  for (let index = 0; index < frames.length; index++) {
    const frame = frames[index];
    const next = frames[index + 1];

    let image;
    try {
      image = shrink(jpeg.decode(frame.data, { useTArray: true, formatAsRGBA: true }), maxWidth);
    }
    catch (ex) {
      debug('Frame %d could not be read: %s', index, ex.message);
      continue;
    }

    if (!size) { size = { width: image.width, height: image.height }; }

    if (image.width !== size.width || image.height !== size.height) {
      debug('Frame %d is %dx%d in a %dx%d recording', index, image.width, image.height, size.width, size.height);
      continue;
    }

    const shown = next ? next.at - frame.at : Math.max(end - frame.at, LAST_FRAME_DELAY);
    const palette = quantize(image.data, 256);

    gif.writeFrame(applyPalette(image.data, palette), image.width, image.height, {
      palette,
      delay: Math.min(Math.max(shown, MIN_DELAY), MAX_DELAY)
    });
    written += 1;

    await breathe();
  }

  if (!written) {
    throw new Error('The recording has no frames to make a gif of');
  }

  gif.finish();

  return Buffer.from(gif.bytes());
};

/**
 * Encode a recording and write it.
 *
 * @param {string} file - Where the gif goes
 * @param {Recording} recording
 * @param {Object} [options] - As `encode` takes them
 */
export const write = async (file: string, recording: Recording, options?: { maxWidth?: number }) => {
  await fs.promises.writeFile(file, await encode(recording, options));
};
