import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const fromSource = __filename.endsWith('.ts');

// Source runs read the skill directly. The published CLI ships a copy in dist.
export function authoringGuide(): string {
  const file = fromSource
    ? '../../ai/skills/ronsel-flow-authoring/references/authoring.md'
    : '../authoring.md';
  return fs.readFileSync(path.resolve(__dirname, file), 'utf8');
}

// Agent shells run in the user's project, which may have no local Ronsel.
export function agentAuthoringGuide(): string {
  const powershell = process.platform === 'win32';
  const quote = (arg: string) => "'" + arg.replaceAll("'", powershell ? "''" : "'\\''") + "'";
  const cli = path.resolve(__dirname, fromSource ? '../cli.ts' : '../cli.js');
  const loader = fromSource ? ' --import ' + quote(pathToFileURL(require.resolve('tsx')).href) : '';
  const command = (powershell ? '& ' : '') + quote(process.execPath) + loader + ' ' + quote(cli);
  return authoringGuide().replaceAll('npx ronsel', () => command);
}
