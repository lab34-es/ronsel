import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { watchContext } from '../../src/helpers/contextWatcher';

test('reports relative paths for writes, replacements and deletes, excluding dependencies and Git', async () => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ronsel-watch-')));
  const folder = path.join(root, 'flows', 'examples');
  const file = path.join(folder, 'sample.md');
  await fs.mkdir(folder, { recursive: true });
  await fs.writeFile(file, 'original');
  const paths: string[] = [];
  let signal: () => void;
  const watcher = watchContext(root, batch => {
    paths.push(...batch);
    if (batch.includes('flows/examples/sample.md')) { signal(); }
  });

  async function expectChange(write: () => Promise<void>) {
    const changed = new Promise<void>(resolve => { signal = resolve; });
    await write();
    await changed;
  }

  try {
    await watcher.ready;
    for (const name of ['.git', 'node_modules']) {
      await fs.mkdir(path.join(root, name));
      await fs.writeFile(path.join(root, name, 'ignored'), 'ignored');
    }
    await expectChange(() => fs.writeFile(file, 'edited'));
    await fs.writeFile(file + '.tmp', 'replacement');
    await expectChange(() => fs.rename(file + '.tmp', file));
    await expectChange(() => fs.unlink(file));
    await expectChange(() => fs.writeFile(file, 'recreated'));
    expect(paths.filter(value => !value.startsWith('flows/examples/'))).toEqual([]);
  } finally {
    await watcher.close();
    await fs.rm(root, { recursive: true, force: true });
  }
});
