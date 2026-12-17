import { suggestMarkdown, suggestStep, type Catalog } from '../../frontend/src/lib/step-suggestions';

const example = 'application: shop\nmethod: create\nparameters:\n  body:\n    name: Jane';
const catalog: Catalog = {
  applications: [
    { slug: 'search', methods: [{ name: 'find' }] },
    { slug: 'shop', methods: [
      { name: 'create', docs: {
        input: [
          { name: 'body.name', type: 'string', required: true },
          { name: 'body.count', type: 'number', required: false, default: '2' }
        ],
        output: { status: 201, body: { id: 'example' } },
        memory: [{ key: 'id', mode: 'write' }, { key: 'token', mode: 'read' }],
        example
      }, parameters: {
        body: { properties: { currency: { enum: ['EUR', 'GBP'] }, active: { default: false } } }
      } },
      { name: 'cancel' },
      { name: 'copy', implemented: false }
    ] }
  ],
  replacers: ['randomName', 'uuid']
};
const header = 'application: shop\nmethod: create\n';
const body = header + 'parameters:\n  body:\n    ';
const options = (source: string, explicit = false, previous: string[] = []) =>
  suggestStep(source, source.length, previous, catalog, explicit).map(item => item.text);

test('ranks previous applications first and scopes methods to the selected application', () => {
  expect(options('application: s', false, [header])).toEqual(['hop', 'earch']);
  expect(options('application: search\nmethod: ')).toEqual(['find']);
  expect(options('application: shop\nmethod: c')).toEqual(['reate\nparameters:\n  body:\n    name: ""', 'ancel']);
  expect(options('application: missing\nmethod: c')).toEqual([]);
});

test('accepting a method focuses the first required field and leaves optional fields out', () => {
  const source = 'application: shop\nmethod: cr';
  const [completion] = suggestStep(source, source.length, [], catalog);
  expect(completion.text.slice(completion.caret - 1)).toBe('""');
  expect(options(header + 'par')[0]).toBe('ameters:\n  body:\n    name: ""');
  expect(options(header + 'parameters:')[0]).toBe('\n  body:\n    name: ""');
});

test('respects existing parameters, duplicate keys and text after the caret', () => {
  const prefix = 'application: shop\nmethod: cr';
  expect(suggestStep(prefix + '\nparameters:\n  body: {}', prefix.length, [], catalog))
    .toEqual([{ text: 'eate', caret: 4 }]);
  expect(suggestStep(prefix + 'other', prefix.length, [], catalog)).toEqual([]);
  expect(options(body + 'count: 1\n    co')).toEqual([]);
  expect(options('application: shop\napp')).toEqual([]);
  expect(options('description: |\n  app')).toEqual([]);
});

test('offers keys, schema values, documented defaults and assertions by YAML path', () => {
  expect(options(body + 'co')).toEqual(['unt: ']);
  expect(options(body + 'currency: ')).toEqual(['EUR', 'GBP']);
  expect(options(body + 'active: ')).toEqual(['false']);
  expect(options(body + 'count: ')).toEqual(['2']);
  expect(options(header + 'test:\n  status: ')).toEqual(['201']);
  expect(options(header + 'test:\n  body:\n    i')).toEqual(['d: ']);
  expect(options('test:\n  currency: ')).toEqual([]);
});

test('completes quoted expressions and only uses memory written by earlier enabled steps', () => {
  const previous = [header + 'memory:\n  order: value', 'enabled: false\nmemory:\n  hidden: value'];
  expect(options(body + 'name: "{{ memory.', false, previous)).toEqual(['id }}"', 'order }}"']);
  const prefix = body + 'name: "{{ ran';
  expect(suggestStep(prefix + '"', prefix.length, previous, catalog)[0].text).toBe('domName }}');
  expect(options(body + 'name: ', true, previous)).toContain('"{{ uuid }}"');
});

test('blank lines keep normal Tab behaviour and explicit requests include complete examples', () => {
  expect(options('')).toEqual([]);
  expect(options('', true)).toContain(example);
  expect(options('    ')).toEqual([]);
});

test('Markdown suggestions stay inside step fences and respect source offsets', () => {
  const source = '---\ntitle: Orders\n---\n\n```step\n' + header + '```\n\n~~~flow-step\nname: "{{ memory.';
  expect(suggestMarkdown(source + '\n~~~', source.length, catalog)[0].text).toBe('id }}"');
  for (const text of ['app', '```yaml\napp', '```step\napp\n```\n\napp', '```step']) {
    expect(suggestMarkdown(text, text.length, catalog)).toEqual([]);
  }
});

test('Enter offers the next missing section without requiring a prefix', () => {
  expect(options('application: shop\n')[0]).toBe('method: ');
  expect(options(header).slice(0, 2)).toEqual(['parameters:\n  body:\n    name: ""', 'test: ']);
  expect(options(header + 't')).toEqual(['est: ']);
  expect(options(header + 'parameters: {}\n')[0]).toBe('test: ');
  expect(options(header + 'test: {}\nparameters: {}\n')[0]).toBe('memory: ');
  const source = '```step\n' + header;
  expect(suggestMarkdown(source + '\n```', source.length, catalog)[0].text).toBe(options(header)[0]);
});

test('Enter offers nested required inputs first, respecting indentation and completed siblings', () => {
  const prefix = header + 'parameters:\n';
  expect(options(prefix)[0]).toBe('  body:\n    name: ""');
  expect(options(prefix + '  ')[0]).toBe('body:\n    name: ""');
  expect(options(prefix + '  body:\n')[0]).toBe('    name: ');
  expect(options(body)[0]).toBe('name: ');
  expect(options(body + 'name: Joe\n')[0]).toBe('    count: ');
  const source = body + 'count: 2\n    ';
  expect(options(source)[0]).toBe('name: ');
  expect(options(source)).not.toContain('count: ');
});

test('Enter suggests documented assertions, retry settings and output references', () => {
  const test = header + 'test:\n';
  expect(options(test)[0]).toBe('  status: 201');
  expect(options(test + '  status: 201\n')[0]).toBe('  body: ');
  expect(options(test + '  body:\n')[0]).toBe('    id: ');
  expect(options(test + '  retry:\n')[0]).toBe('    times: ');
  expect(options(test + '  retry:\n    times: 3\n')[0]).toBe('    delay: ');
  expect(options(header + 'memory:\n')[0]).toBe('  id: "{{ body.id }}"');
});

test('required groups and validator fields outrank optional inputs even when documented last', () => {
  const local: Catalog = {
    replacers: [],
    applications: [{ slug: 'shop', methods: [{
      name: 'create',
      docs: { input: [
        { name: 'query.limit', required: false },
        { name: 'body.note', required: false },
        { name: 'body.name', required: true }
      ] },
      parameters: { body: { required: ['quantity'] } }
    }] }]
  };
  const group = header + 'parameters:\n';
  const [first] = suggestStep(group, group.length, [], local);
  expect(first.text).toBe('  body:\n    name: \n    quantity:');
  expect(first.text.slice(0, first.caret)).toBe('  body:\n    name: ');
  const partial = group + '  body:\n    name: Joe\n';
  const missing = suggestStep(partial, partial.length, [], local).map(item => item.text);
  expect(missing.slice(0, 3)).toEqual(['    quantity: ', '    note: ', '  query: ']);
});
