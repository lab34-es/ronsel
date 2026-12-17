import { watch } from 'chokidar';
import path from 'node:path';

/** One watcher per server. Editors and agents may replace a file by renaming
 * a temporary file over it. Batch bursts without waiting for a turn to end. */
export function watchContext(root: string, notify: (paths: string[]) => void) {
  const pending = new Set<string>();
  let timer: NodeJS.Timeout | undefined;
  const watcher = watch('.', {
    cwd: root,
    ignoreInitial: true,
    followSymlinks: false,
    ignored: file => path.relative(root, path.resolve(root, file)).split(path.sep)
      .some(part => part === '.git' || part === 'node_modules' || part === '.DS_Store'),
    atomic: 100
  });

  watcher.on('error', error => console.warn('Context watcher:', error));
  watcher.on('all', (_event, file) => {
    const relative = path.relative(root, path.resolve(root, file));
    if (!relative || relative.startsWith('..' + path.sep) || relative === '..' || path.isAbsolute(relative)) { return; }
    pending.add(relative.split(path.sep).join('/'));
    timer ??= setTimeout(() => {
      timer = undefined;
      notify([...pending]);
      pending.clear();
    }, 80);
  });

  return {
    ready: new Promise<void>(resolve => watcher.once('ready', resolve)),
    close: () => {
      clearTimeout(timer);
      return watcher.close();
    }
  };
}
