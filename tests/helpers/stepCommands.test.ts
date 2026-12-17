import { parse } from 'yaml';
import { detectSlash, expandTemplate, filterSlashCommands } from '../../frontend/src/lib/slash-commands';
import { stepCommands } from '../../frontend/src/lib/step-commands';

const methods = stepCommands([{
  slug: 'shop',
  methods: [
    {
      name: 'createOrder',
      docs: { input: [
        { name: 'body.customer.name', type: 'string', required: true },
        { name: 'body.lines', type: 'object[]', required: true },
        { name: 'query.*', required: false }
      ] },
      parameters: {
        body: {
          required: ['lines', 'total'],
          properties: {
            customer: { required: ['id'] },
            shipping: { required: ['address'] }
          }
        },
        headers: { required: ['x-id'] }
      }
    },
    { name: 'reset' },
    { name: 'missing', implemented: false }
  ]
}]);

test('searches by application and method without exposing documentation-only methods', () => {
  expect(filterSlashCommands('SHOP', methods)).toEqual(methods);
  expect(methods.map(command => command.label)).toEqual(['createOrder', 'reset']);
  expect(filterSlashCommands('step order sh', methods)).toEqual([methods[0]]);
  expect(filterSlashCommands('step ', methods)).toEqual(methods);
  expect(filterSlashCommands('step unknown', methods)).toEqual([]);
  expect(filterSlashCommands('heading', methods)[0].id).toBe('h1');
});

test('accepts multiple words only after /step and ignores slashes in URLs', () => {
  const text = 'Use /step shop create here';
  expect(detectSlash(text, text.indexOf(' here'))).toEqual({ start: 4, query: 'step shop create' });
  expect(detectSlash('/shop create', 12)).toBeNull();
  expect(detectSlash('https://shop', 12)).toBeNull();
});

test('combines documented paths with required validator fields and skips optional parents', () => {
  const { text, caret } = expandTemplate(methods[0].template);
  expect(text.slice(caret - 1, caret + 1)).toBe('""');
  expect(parse(text.split('\n').slice(1, -1).join('\n'))).toEqual({
    application: 'shop',
    method: 'createOrder',
    parameters: {
      body: { customer: { name: '', id: null }, lines: [], total: null },
      headers: { 'x-id': null }
    }
  });
});

test('places the caret at the first required scalar and preserves YAML-sensitive names', () => {
  const [command] = stepCommands([{ slug: 'true', methods: [{
    name: 'a: b', parameters: { body: { required: ['a', 'b'] } }
  }] }]);
  const { text, caret } = expandTemplate(command.template);
  expect(text.slice(0, caret)).toMatch(/a: $/);
  const filled = text.slice(0, caret) + '12' + text.slice(caret);
  expect(parse(filled.split('\n').slice(1, -1).join('\n'))).toEqual({
    application: 'true', method: 'a: b', parameters: { body: { a: 12, b: null } }
  });
});

test('omits empty parameters and keeps the caret in the step', () => {
  const { text, caret } = expandTemplate(methods[1].template);
  expect(text).toBe('```step\napplication: shop\nmethod: reset\n```');
  expect(text.slice(caret)).toBe('\n```');
});
