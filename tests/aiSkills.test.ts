import fs from 'fs';
import path from 'path';
import YAML from 'yaml';

// ai/ is a Claude Code plugin, and the repository a marketplace that offers
// it. None of it is compiled or run by this package, so nothing else would
// notice a skill renamed without its folder, or a manifest pointing nowhere:
// `claude plugin validate` would, and CI has no `claude`.

const ROOT = path.join(__dirname, '..');
const SKILLS = path.join(ROOT, 'ai', 'skills');

const read = (...parts: string[]) => fs.readFileSync(path.join(ROOT, ...parts), 'utf8');
const json = (...parts: string[]) => JSON.parse(read(...parts));

const skills = fs.readdirSync(SKILLS, { withFileTypes: true })
  .filter(entry => entry.isDirectory())
  .map(entry => entry.name);

function skillFile(skill: string) {
  const text = read('ai', 'skills', skill, 'SKILL.md');
  const match = /^---\n([\s\S]*?)\n---\n/.exec(text);
  if (!match) {
    throw new Error(`ai/skills/${skill}/SKILL.md does not open with frontmatter`);
  }
  return { meta: YAML.parse(match[1]), text };
}

test('there is a skill to offer', () => {
  expect(skills.length).toBeGreaterThan(0);
});

describe.each(skills)('the skill %s', skill => {
  test('is named after its folder, in the letters the specification allows', () => {
    const { name } = skillFile(skill).meta;

    expect(name).toBe(skill);
    expect(name).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
    expect(name.length).toBeLessThanOrEqual(64);
  });

  test('describes itself within what an agent is shown', () => {
    const { description } = skillFile(skill).meta;

    expect(typeof description).toBe('string');
    expect(description.trim().length).toBeGreaterThan(0);
    expect(description.length).toBeLessThanOrEqual(1024);
  });

  test('keeps SKILL.md short enough to be read whole', () => {
    expect(skillFile(skill).text.split('\n').length).toBeLessThanOrEqual(500);
  });

  test('cites only files that came with it', () => {
    const cited = skillFile(skill).text.match(/(?<=^|[`\s(])(?:assets|references|scripts)\/[\w./-]*/gm) || [];
    const missing = cited
      .map(found => found.replace(/\.+$/, ''))
      .filter(found => !fs.existsSync(path.join(SKILLS, skill, found)));

    expect(cited.length).toBeGreaterThan(0);
    expect(missing).toEqual([]);
  });
});

describe('ronsel-e2e-plan', () => {
  test('has a template for every file its checker requires of a kit', () => {
    const checker = read('ai', 'skills', 'ronsel-e2e-plan', 'scripts', 'check_kit.py');
    const required = JSON.parse(/^REQUIRED = (\[.*\])$/m.exec(checker)![1]);
    const templates = fs.readdirSync(path.join(SKILLS, 'ronsel-e2e-plan', 'assets'));

    expect(required.length).toBeGreaterThan(0);
    expect(templates).toEqual(expect.arrayContaining(required));
  });
});

describe('the manifests that make the repository a marketplace', () => {
  const marketplace = json('.claude-plugin', 'marketplace.json');
  const plugin = json('ai', '.claude-plugin', 'plugin.json');

  test('every plugin is a folder of this repository with skills in it', () => {
    expect(marketplace.plugins.length).toBeGreaterThan(0);

    for (const entry of marketplace.plugins) {
      expect(entry.source).toMatch(/^\.\//);
      expect(entry.source).not.toContain('..');
      expect(fs.statSync(path.join(ROOT, entry.source, 'skills')).isDirectory()).toBe(true);
    }
  });

  test('the plugin answers to the name the marketplace lists it under', () => {
    const entry = marketplace.plugins.find((listed: { source: string }) => listed.source === './ai');

    expect(entry).toBeDefined();
    expect(plugin.name).toBe(entry.name);
  });

  test('nobody wrote a version number: the commit is the version', () => {
    expect(marketplace).not.toHaveProperty('version');
    expect(marketplace.metadata || {}).not.toHaveProperty('version');
    expect(plugin).not.toHaveProperty('version');

    for (const entry of marketplace.plugins) {
      expect(entry).not.toHaveProperty('version');
    }
  });
});
