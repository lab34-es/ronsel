// yargs-parser v22 is ESM-only; Node's require(esm) handles it at runtime,
// but jest's module system does not — mock it out.
jest.mock('yargs-parser', () => () => ({}));

import fs from 'fs';
import os from 'os';
import path from 'path';

// The explorer works on the context directory itself: point it at a throwaway
// one. realpath, because macOS hands out /var, a symlink to /private/var, and
// git answers with the real one.
const mockContext = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ronsel-files-')));
const CONTEXT = mockContext;

jest.mock('../../src/helpers/paths', () => ({
  contextRoot: async () => mockContext
}));

import * as git from '../../src/helpers/git';
import * as files from '../../src/helpers/contextFiles';

const at = (relative: string) => path.join(CONTEXT, relative);

const write = (relative: string, content: string | Buffer = '') => {
  fs.mkdirSync(path.dirname(at(relative)), { recursive: true });
  fs.writeFileSync(at(relative), content);
};

const names = (entries: files.ContextEntry[]) => entries.map(entry => entry.name);

beforeEach(() => {
  for (const entry of fs.readdirSync(CONTEXT)) {
    fs.rmSync(at(entry), { recursive: true, force: true });
  }
  write('flows/team/login.md', '# Login\n');
  write('flows/a.md', '# A\n');
  write('applications/acme/index.ts', '// acme\n');
  write('views.yaml', 'views: []\n');
});

afterAll(() => {
  fs.rmSync(CONTEXT, { recursive: true, force: true });
});

describe('list', () => {
  test('with nothing asked, lists the context directory itself', async () => {
    const listed = await files.list();

    expect(Object.keys(listed)).toEqual(['']);
    expect(listed['']).toEqual([
      { name: 'applications', path: 'applications', type: 'folder', ignored: false, link: false },
      { name: 'flows', path: 'flows', type: 'folder', ignored: false, link: false },
      { name: 'views.yaml', path: 'views.yaml', type: 'file', ignored: false, link: false }
    ]);
  });

  test('lists only what is directly inside a directory', async () => {
    const listed = await files.list('flows');

    expect(listed.flows.map(entry => entry.path)).toEqual(['flows/team', 'flows/a.md']);
  });

  test('answers for several directories at once, each one once', async () => {
    const listed = await files.list(['', 'flows', 'flows/team', 'flows']);

    expect(Object.keys(listed).sort()).toEqual(['', 'flows', 'flows/team']);
    expect(names(listed['flows/team'])).toEqual(['login.md']);
  });

  test('an empty list of directories is the context directory', async () => {
    expect(Object.keys(await files.list([]))).toEqual(['']);
  });

  test('a directory that is gone, or is a file, is missing from the answer', async () => {
    const listed = await files.list(['flows', 'nowhere', 'views.yaml']);

    expect(Object.keys(listed)).toEqual(['flows']);
  });

  test('folders come first, and names sort the way a person reads them', async () => {
    write('sorted/b10.md');
    write('sorted/b2.md');
    write('sorted/A.md');
    write('sorted/zeta/x.md');
    write('sorted/Alpha/x.md');

    expect(names((await files.list('sorted')).sorted))
      .toEqual(['Alpha', 'zeta', 'A.md', 'b2.md', 'b10.md']);
  });

  test('never shows .git, nor what the operating system leaves behind', async () => {
    write('.git/HEAD', 'ref: refs/heads/main\n');
    write('.DS_Store');
    write('flows/Thumbs.db');
    write('.gitignore', '');

    const listed = await files.list(['', 'flows']);

    expect(names(listed[''])).toEqual(['applications', 'flows', '.gitignore', 'views.yaml']);
    expect(names(listed.flows)).toEqual(['team', 'a.md']);
  });

  test('a link is drawn as what it points to, and a broken one as a file', async () => {
    fs.symlinkSync(at('flows'), at('linked-folder'));
    fs.symlinkSync(at('views.yaml'), at('linked-file'));
    fs.symlinkSync(at('nowhere'), at('broken'));

    const byName = Object.fromEntries((await files.list())[''].map(entry => [entry.name, entry]));

    expect(byName['linked-folder']).toMatchObject({ type: 'folder', link: true });
    expect(byName['linked-file']).toMatchObject({ type: 'file', link: true });
    expect(byName.broken).toMatchObject({ type: 'file', link: true });
  });

  test('refuses a directory outside the context, and anything of git', async () => {
    await expect(files.list('..')).rejects.toThrow('outside of the context directory');
    await expect(files.list(['flows', '../..'])).rejects.toThrow('outside of the context directory');
    await expect(files.list('.git')).rejects.toThrow('belongs to git');
  });

  test('marks what .gitignore keeps out of the repository', async () => {
    await git.run(['init', '--initial-branch=main'], CONTEXT);
    write('.gitignore', 'node_modules/\n*.log\n');
    write('node_modules/dep/index.js');
    write('flows/debug.log');

    const listed = await files.list(['', 'flows', 'node_modules']);
    const ignored = (directory: string) =>
      listed[directory].filter(entry => entry.ignored).map(entry => entry.path);

    expect(ignored('')).toEqual(['node_modules']);
    expect(ignored('flows')).toEqual(['flows/debug.log']);
    // Whatever is inside an ignored folder is ignored with it
    expect(ignored('node_modules')).toEqual(['node_modules/dep']);
  });
});

describe('read', () => {
  test('returns the content of a text file', async () => {
    await expect(files.read('flows/a.md')).resolves.toEqual({
      path: 'flows/a.md',
      size: 4,
      content: '# A\n',
      binary: false,
      tooLarge: false
    });
  });

  test('a leading slash still means the context directory', async () => {
    expect((await files.read('/flows/a.md')).path).toBe('flows/a.md');
  });

  test('a binary file comes back without its content', async () => {
    write('shot.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01, 0x02]));

    await expect(files.read('shot.png')).resolves.toMatchObject({ binary: true, content: '', size: 7 });
  });

  test('a file too large to edit comes back without its content', async () => {
    write('big.txt', Buffer.alloc(5 * 1024 * 1024 + 1, 'a'));

    await expect(files.read('big.txt')).resolves.toMatchObject({ tooLarge: true, content: '', binary: false });
  });

  test('refuses what is not a file of the context', async () => {
    await expect(files.read('nowhere.md')).rejects.toThrow('File not found: nowhere.md');
    await expect(files.read('flows')).rejects.toThrow('"flows" is not a file');
    await expect(files.read('')).rejects.toThrow('A path is required');
    await expect(files.read(undefined)).rejects.toThrow('A path is required');
    await expect(files.read('../secret')).rejects.toThrow('outside of the context directory');
    await expect(files.read('/../secret')).rejects.toThrow('outside of the context directory');
    await expect(files.read('.git/config')).rejects.toThrow('belongs to git');
    await expect(files.read('flows/.GIT/config')).rejects.toThrow('belongs to git');
  });
});

describe('write', () => {
  test('replaces the content of a file', async () => {
    await expect(files.write('flows/a.md', '# B\n')).resolves.toEqual({ path: 'flows/a.md' });

    expect(fs.readFileSync(at('flows/a.md'), 'utf8')).toBe('# B\n');
  });

  test('creates the file, and the folders on the way, when they are missing', async () => {
    await files.write('notes/deep/todo.md', 'x');

    expect(fs.readFileSync(at('notes/deep/todo.md'), 'utf8')).toBe('x');
  });

  test('no content is an empty file', async () => {
    await files.write('empty.txt', undefined);

    expect(fs.readFileSync(at('empty.txt'), 'utf8')).toBe('');
  });

  test('refuses to write over a folder, or outside the context', async () => {
    await expect(files.write('flows', 'x')).rejects.toThrow('"flows" is not a file');
    await expect(files.write('../x', 'x')).rejects.toThrow('outside of the context directory');
    await expect(files.write('.git/config', 'x')).rejects.toThrow('belongs to git');
  });
});

describe('create', () => {
  test('creates an empty file by default', async () => {
    await expect(files.create('flows/new.md')).resolves.toEqual({ path: 'flows/new.md', type: 'file' });

    expect(fs.readFileSync(at('flows/new.md'), 'utf8')).toBe('');
  });

  test('creates a file with content, and the folders on the way', async () => {
    await files.create('docs/guide/intro.md', { type: 'file', content: '# Intro\n' });

    expect(fs.readFileSync(at('docs/guide/intro.md'), 'utf8')).toBe('# Intro\n');
  });

  test('creates a folder', async () => {
    await expect(files.create('flows/billing/eu', { type: 'folder' }))
      .resolves.toEqual({ path: 'flows/billing/eu', type: 'folder' });

    expect(fs.statSync(at('flows/billing/eu')).isDirectory()).toBe(true);
  });

  test('never replaces what is already there', async () => {
    await expect(files.create('flows/a.md')).rejects.toMatchObject({ code: 'EEXISTS' });
    await expect(files.create('flows', { type: 'folder' })).rejects.toMatchObject({ code: 'EEXISTS' });

    expect(fs.readFileSync(at('flows/a.md'), 'utf8')).toBe('# A\n');
  });

  test('refuses the context directory itself, and anything outside it', async () => {
    await expect(files.create('')).rejects.toThrow('A path is required');
    await expect(files.create('../x.md')).rejects.toThrow('outside of the context directory');
    await expect(files.create('.git/hooks/pre-commit')).rejects.toThrow('belongs to git');
  });
});

describe('rename', () => {
  test('renames a file', async () => {
    await expect(files.rename('flows/a.md', 'flows/b.md'))
      .resolves.toEqual({ path: 'flows/b.md', previousPath: 'flows/a.md' });

    expect(fs.existsSync(at('flows/a.md'))).toBe(false);
    expect(fs.readFileSync(at('flows/b.md'), 'utf8')).toBe('# A\n');
  });

  test('renames a folder with everything in it', async () => {
    await files.rename('flows/team', 'flows/squad');

    expect(fs.existsSync(at('flows/squad/login.md'))).toBe(true);
  });

  test('moves, creating the folders on the way', async () => {
    await files.rename('flows/a.md', 'archive/2026/a.md');

    expect(fs.existsSync(at('archive/2026/a.md'))).toBe(true);
  });

  test('renaming something to its own name changes nothing', async () => {
    await expect(files.rename('flows/a.md', 'flows/a.md'))
      .resolves.toEqual({ path: 'flows/a.md', previousPath: 'flows/a.md' });
  });

  test('a change of casing only is a rename, not a clash', async () => {
    await files.rename('flows/a.md', 'flows/A.md');

    expect(fs.readdirSync(at('flows'))).toContain('A.md');
  });

  test('refuses a name that is taken', async () => {
    await expect(files.rename('flows/a.md', 'views.yaml')).rejects.toMatchObject({ code: 'EEXISTS' });

    expect(fs.readFileSync(at('views.yaml'), 'utf8')).toBe('views: []\n');
  });

  test('refuses to move a folder inside itself', async () => {
    await expect(files.rename('flows', 'flows/inner/flows')).rejects.toThrow('Cannot move a folder inside itself');
  });

  test('refuses what is not there, and either end outside the context', async () => {
    await expect(files.rename('nowhere.md', 'x.md')).rejects.toThrow('File not found: nowhere.md');
    await expect(files.rename('flows/a.md', '../a.md')).rejects.toThrow('outside of the context directory');
    await expect(files.rename('../a.md', 'flows/z.md')).rejects.toThrow('outside of the context directory');
    await expect(files.rename('flows/a.md', '.git/a.md')).rejects.toThrow('belongs to git');
  });
});

describe('copyName', () => {
  test.each([
    ['a.md', false, 'a copy.md'],
    ['a copy.md', false, 'a copy 2.md'],
    ['a copy 2.md', false, 'a copy 3.md'],
    ['a copy 19.md', false, 'a copy 20.md'],
    ['archive.tar.gz', false, 'archive.tar copy.gz'],
    ['.env', false, '.env copy'],
    ['Makefile', false, 'Makefile copy'],
    ['team', true, 'team copy'],
    ['team copy', true, 'team copy 2'],
    // A folder's dot is part of its name, not an extension
    ['v1.2', true, 'v1.2 copy']
  ])('%s -> %s', (name, isFolder, expected) => {
    expect(files.copyName(name as string, isFolder as boolean)).toBe(expected);
  });
});

describe('duplicate', () => {
  test('copies a file next to itself', async () => {
    await expect(files.duplicate('flows/a.md'))
      .resolves.toEqual({ path: 'flows/a copy.md', previousPath: 'flows/a.md', type: 'file' });

    expect(fs.readFileSync(at('flows/a copy.md'), 'utf8')).toBe('# A\n');
    expect(fs.readFileSync(at('flows/a.md'), 'utf8')).toBe('# A\n');
  });

  test('takes the first copy name that is free', async () => {
    await files.duplicate('flows/a.md');
    await files.duplicate('flows/a.md');

    expect((await files.duplicate('flows/a.md')).path).toBe('flows/a copy 3.md');
  });

  test('copies a folder with everything in it', async () => {
    await expect(files.duplicate('flows/team'))
      .resolves.toEqual({ path: 'flows/team copy', previousPath: 'flows/team', type: 'folder' });

    expect(fs.readFileSync(at('flows/team copy/login.md'), 'utf8')).toBe('# Login\n');
  });

  test('copies a file at the root of the context', async () => {
    expect((await files.duplicate('views.yaml')).path).toBe('views copy.yaml');
  });

  test('refuses what is not there, or not of the context', async () => {
    await expect(files.duplicate('nowhere.md')).rejects.toThrow('File not found: nowhere.md');
    await expect(files.duplicate('')).rejects.toThrow('A path is required');
    await expect(files.duplicate('../x')).rejects.toThrow('outside of the context directory');
  });
});

describe('remove', () => {
  test('deletes a file', async () => {
    await expect(files.remove('flows/a.md')).resolves.toEqual({ path: 'flows/a.md' });

    expect(fs.existsSync(at('flows/a.md'))).toBe(false);
  });

  test('deletes a folder with everything in it', async () => {
    await files.remove('flows');

    expect(fs.existsSync(at('flows'))).toBe(false);
  });

  test('deletes a broken link, which nothing else can get rid of', async () => {
    fs.symlinkSync(at('nowhere'), at('broken'));

    await files.remove('broken');

    expect(fs.lstatSync(at('broken'), { throwIfNoEntry: false })).toBeUndefined();
  });

  test('deletes a link, not what it points to', async () => {
    fs.symlinkSync(at('flows'), at('linked'));

    await files.remove('linked');

    expect(fs.existsSync(at('flows/a.md'))).toBe(true);
  });

  test('refuses the context directory itself, what is not there, and git', async () => {
    await expect(files.remove('')).rejects.toThrow('A path is required');
    await expect(files.remove('.')).rejects.toThrow('A path is required');
    await expect(files.remove('nowhere')).rejects.toThrow('File not found: nowhere');
    await expect(files.remove('..')).rejects.toThrow('outside of the context directory');
    await expect(files.remove('.git')).rejects.toThrow('belongs to git');

    expect(fs.existsSync(at('flows/a.md'))).toBe(true);
  });
});
