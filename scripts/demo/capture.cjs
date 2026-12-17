const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

// Timestamp frames at capture, independently of browser or encoder throughput.
async function capture(page, dir) {
  const session = await page.context().newCDPSession(page);
  const frames = [];
  let running = true;
  const loop = (async () => {
    while (running) {
      const time = performance.now();
      const { data } = await session.send('Page.captureScreenshot', {
        format: 'png',
        optimizeForSpeed: true,
      });
      const name = frames.length + '.png';
      fs.writeFileSync(path.join(dir, name), Buffer.from(data, 'base64'));
      frames.push({ time, name });
      const delay = time + 26 - performance.now();
      if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
    }
  })();
  return async () => {
    running = false;
    await loop;
    frames.push({ time: performance.now() });
    fs.writeFileSync(path.join(dir, 'frames.json'), JSON.stringify(frames));
  };
}

function encode(dir, output) {
  const frames = JSON.parse(fs.readFileSync(path.join(dir, 'frames.json')));
  const args = ['-loop', '0', '-lossless', '-m', '3', '-q', '60', '-kmax', '0'];
  let list = '',
    held = 0,
    first;
  for (let i = 0; i < frames.length - 1; i++) {
    const { name, time } = frames[i];
    const ms = Math.round(frames[i + 1].time) - Math.round(time);
    list += 'file ' + name + '\noption framerate 1000\nduration ' + ms / 1000 + '\n';
    if (!held) first = name;
    held += ms;
    if (held >= 58 || i === frames.length - 2) {
      args.push('-d', String(held), first);
      held = 0;
    }
  }
  list += 'file ' + frames.at(-2).name + '\noption framerate 1000\n';
  fs.writeFileSync(path.join(dir, 'movie.txt'), list);
  const options = { cwd: dir, stdio: 'inherit' };
  execFileSync(
    'ffmpeg',
    [
      '-v',
      'error',
      '-y',
      '-f',
      'concat',
      '-safe',
      '0',
      '-i',
      'movie.txt',
      '-vf',
      'fps=30,format=yuv420p',
      '-an',
      '-c:v',
      'libx264',
      '-preset',
      'fast',
      '-crf',
      '14',
      '-movflags',
      '+faststart',
      'create-flow.mp4',
    ],
    options,
  );
  execFileSync('img2webp', [...args, '-o', 'create-flow.webp'], options);
  for (const name of ['create-flow.mp4', 'create-flow.webp'])
    fs.copyFileSync(path.join(dir, name), path.join(output, name));
}
module.exports = { capture, encode };
