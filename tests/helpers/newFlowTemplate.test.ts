import { parse } from 'yaml';
import { newFlowTemplate } from '../../frontend/src/lib/templates';
import { parseDocument, serializeDocument } from '../../frontend/src/lib/markdown-blocks';

test.each(['Coffee checkout', 'Order: #42', 'true'])('a new flow keeps the title %s and has an empty body', title => {
  const source = newFlowTemplate(title);
  const doc = parseDocument(source);
  expect(doc.blocks).toEqual([]);
  expect(parse(doc.head.split('---')[1])).toEqual({ title });
  expect(serializeDocument(doc)).toBe(source);
});
