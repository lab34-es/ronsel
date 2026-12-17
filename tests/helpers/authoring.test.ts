// yargs-parser v22 is ESM-only; Node's require(esm) handles it at runtime,
// but jest's module system does not — mock it out.
jest.mock('yargs-parser', () => () => ({}));

jest.mock('../../src/helpers/applications', () => ({
  parseApplications: jest.fn(async () => [
    {
      name: 'calculator',
      description: 'Does maths',
      methods: [
        { name: 'add', description: 'Adds', docs: {}, parameters: {} },
        { name: 'multiply', description: 'Multiplies', docs: {}, parameters: {} },
        { name: 'divide', implemented: false, docs: {} }
      ]
    }
  ])
}));

import * as authoring from '../../src/helpers/authoring';

const CATALOGUE = [
  { name: 'calculator', methods: [{ name: 'add' }, { name: 'multiply' }] },
  { name: 'httpbin', methods: [{ name: 'get' }] }
];

const DOCUMENT = [
  '---',
  'title: Sums',
  '---',
  '',
  '# Sums',
  '',
  'Adds two numbers.',
  '',
  '```step',
  'application: calculator',
  'method: add',
  'parameters:',
  '  body:',
  '    a: 1',
  '    b: 2',
  '```',
  ''
].join('\n');

describe('authoring.validateDocument', () => {
  test('accepts a valid document', () => {
    expect(authoring.validateDocument(DOCUMENT, CATALOGUE)).toEqual([]);
  });

  test('rejects a document without step blocks', () => {
    const problems = authoring.validateDocument('# Just prose', CATALOGUE);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/no ```step blocks/);
  });

  test('reports invalid step YAML', () => {
    const broken = ['```step', 'application: calculator', '  method: [oops', '```'].join('\n');
    const problems = authoring.validateDocument(broken, CATALOGUE);
    expect(problems.join(' ')).toMatch(/step 1: Invalid step YAML/);
  });

  test('reports unknown applications and methods', () => {
    const document = [
      '```step',
      'application: nope',
      'method: add',
      '```',
      '',
      '```step',
      'application: calculator',
      'method: divide',
      '```'
    ].join('\n');

    const problems = authoring.validateDocument(document, CATALOGUE);
    expect(problems).toEqual([
      'step 1: unknown application "nope"',
      'step 2: application "calculator" has no method "divide"'
    ]);
  });

  test('requires both application and method', () => {
    const document = ['```step', 'description: does nothing', '```'].join('\n');
    expect(authoring.validateDocument(document, CATALOGUE)).toEqual([
      'step 1: both "application" and "method" are required'
    ]);
  });
});

test('omits documented methods without an implementation', async () => {
  const [calculator] = await authoring.applicationsCatalogue();
  expect(calculator.methods.map(method => method.name)).toEqual(['add', 'multiply']);
});
