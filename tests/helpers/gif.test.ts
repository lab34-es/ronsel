import fs from 'fs';
import os from 'os';
import path from 'path';

import jpeg from 'jpeg-js';

import * as gif from '../../src/helpers/gif';

/** A frame of one colour, as the JPEG a browser would send. */
const frameOf = (width: number, height: number, [red, green, blue]: number[]): Buffer => {
  const data = Buffer.alloc(width * height * 4);

  for (let offset = 0; offset < data.length; offset += 4) {
    data[offset] = red;
    data[offset + 1] = green;
    data[offset + 2] = blue;
    data[offset + 3] = 255;
  }

  return jpeg.encode({ data, width, height }, 90).data;
};

const RED = [220, 30, 30];
const BLUE = [30, 30, 220];

/**
 * What a gif says about itself: its size in the header, and one graphic
 * control extension -- with a delay in hundredths of a second -- per frame.
 */
const describeGif = (bytes: Buffer) => {
  const delays: number[] = [];

  for (let at = 0; at < bytes.length - 7; at++) {
    if (bytes[at] === 0x21 && bytes[at + 1] === 0xf9 && bytes[at + 2] === 0x04 && bytes[at + 7] === 0x00) {
      delays.push(bytes.readUInt16LE(at + 4) * 10);
    }
  }

  return {
    signature: bytes.subarray(0, 6).toString('latin1'),
    width: bytes.readUInt16LE(6),
    height: bytes.readUInt16LE(8),
    delays
  };
};

describe('gif.recorder', () => {
  /** A clock that only moves when told to. */
  const clock = () => {
    let at = 1000;
    return { now: () => at, tick: (ms: number) => { at += ms; } };
  };

  const frame = Buffer.from('frame');

  test('keeps a few frames a second, not every one the page drew', () => {
    const time = clock();
    const recording = gif.recorder({ interval: 200, now: time.now });

    // A page animating: a frame every 40 ms for a second
    for (let n = 0; n < 25; n++) {
      recording.push(frame);
      time.tick(40);
    }

    expect(recording.count).toBe(5);
    expect(recording.take().frames.map(kept => kept.at)).toEqual([1000, 1200, 1400, 1600, 1800, 1960]);
  });

  test('the last thing the page showed is the last frame, kept or not', () => {
    const time = clock();
    const recording = gif.recorder({ interval: 200, now: time.now });
    const last = Buffer.from('the confirmation page');

    recording.push(frame);
    time.tick(50);
    recording.push(last);
    time.tick(700);

    const { frames, end } = recording.take();
    expect(frames).toHaveLength(2);
    expect(frames[1]).toEqual({ data: last, at: 1050 });
    expect(end).toBe(1750);
  });

  test('a frame that was kept is not added twice', () => {
    const time = clock();
    const recording = gif.recorder({ now: time.now });

    recording.push(frame);

    expect(recording.take().frames).toHaveLength(1);
  });

  test('a long recording gets coarser instead of bigger', () => {
    const time = clock();
    const recording = gif.recorder({ interval: 100, limit: 4, now: time.now });

    for (let n = 0; n < 9; n++) {
      recording.push(frame);
      time.tick(100);
    }

    // Past four frames every other one went and the pace halved, twice over
    expect(recording.count).toBeLessThanOrEqual(4);
    expect(recording.take().frames.map(kept => kept.at)).toEqual([1000, 1400, 1800]);
  });

  test('nothing is not a frame', () => {
    const recording = gif.recorder();

    recording.push(Buffer.alloc(0));
    recording.push(undefined as any);

    expect(recording.count).toBe(0);
    expect(recording.take().frames).toEqual([]);
  });

  test('runs on the real clock unless given another', () => {
    const before = Date.now();
    const recording = gif.recorder();

    recording.push(frame);

    expect(recording.take().frames[0].at).toBeGreaterThanOrEqual(before);
  });
});

describe('gif.encode', () => {
  test('makes a gif of the frames, each on screen as long as it was', async () => {
    const bytes = await gif.encode({
      frames: [
        { data: frameOf(32, 16, RED), at: 0 },
        { data: frameOf(32, 16, BLUE), at: 400 }
      ],
      end: 500
    });

    expect(describeGif(bytes)).toEqual({
      signature: 'GIF89a',
      width: 32,
      height: 16,
      // The last frame stays long enough to be seen before it starts again
      delays: [400, gif.LAST_FRAME_DELAY]
    });
  });

  test('a page that sat still does not make the gif sit still, and a blink is not instant', async () => {
    const bytes = await gif.encode({
      frames: [
        { data: frameOf(8, 8, RED), at: 0 },
        { data: frameOf(8, 8, BLUE), at: 60000 },
        { data: frameOf(8, 8, RED), at: 60001 }
      ],
      end: 90000
    });

    expect(describeGif(bytes).delays).toEqual([gif.MAX_DELAY, gif.MIN_DELAY, gif.MAX_DELAY]);
  });

  test('a page wider than a gif should be is scaled down by a whole factor', async () => {
    const bytes = await gif.encode(
      { frames: [{ data: frameOf(40, 20, RED), at: 0 }], end: 100 },
      { maxWidth: 16 }
    );

    // 40 wide into 16 needs a factor of three
    expect(describeGif(bytes)).toMatchObject({ width: 13, height: 6 });
  });

  test('a page that fits is left at its size', async () => {
    const bytes = await gif.encode({ frames: [{ data: frameOf(40, 20, RED), at: 0 }], end: 100 });

    expect(describeGif(bytes)).toMatchObject({ width: 40, height: 20 });
  });

  test('a frame that cannot be read, or changed size half way, is left out', async () => {
    const bytes = await gif.encode({
      frames: [
        { data: frameOf(16, 16, RED), at: 0 },
        { data: Buffer.from('not a jpeg'), at: 200 },
        { data: frameOf(32, 16, BLUE), at: 400 },
        { data: frameOf(16, 16, BLUE), at: 600 }
      ],
      end: 700
    });

    expect(describeGif(bytes)).toMatchObject({ width: 16, height: 16 });
    expect(describeGif(bytes).delays).toHaveLength(2);
  });

  test('a recording with nothing usable in it is an error, not an empty gif', async () => {
    await expect(gif.encode({ frames: [], end: 0 })).rejects.toThrow('no frames');
    await expect(gif.encode({ frames: [{ data: Buffer.from('junk'), at: 0 }], end: 1 })).rejects.toThrow('no frames');
  });

  test('lets the rest of the run have its turn between frames', async () => {
    const immediate = jest.spyOn(global, 'setImmediate');

    await gif.encode({
      frames: [{ data: frameOf(8, 8, RED), at: 0 }, { data: frameOf(8, 8, BLUE), at: 200 }],
      end: 300
    });

    expect(immediate).toHaveBeenCalledTimes(2);
  });
});

describe('gif.write', () => {
  test('writes the gif where it was told to', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ronsel-gif-'));
    const file = path.join(dir, 'recording.gif');

    try {
      await gif.write(file, { frames: [{ data: frameOf(8, 8, RED), at: 0 }], end: 100 });

      expect(describeGif(fs.readFileSync(file)).signature).toBe('GIF89a');
    }
    finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
