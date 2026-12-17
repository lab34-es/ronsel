import * as apps from './applications';
import * as markdownFlows from './markdownFlows';

/**
 * Describe the applications the flow can drive.
 *
 * Applications document themselves through the JSDoc blocks of their
 * index.ts: the description of the application and, per method, its
 * description, input parameters, output, memory usage and example step.
 *
 * @returns {Promise<Array<Object>>}
 */
export const applicationsCatalogue = async () => {
  const parsed = await apps.parseApplications();

  return parsed.map(app => ({
    name: app.name,
    description: app.description || undefined,
    methods: (app.methods || [])
      .filter(method => method.implemented !== false)
      .map(method => {
        const docs = method.docs || {};
        return {
          name: method.name,
          description: method.description || undefined,
          input: docs.input && docs.input.length ? docs.input : undefined,
          output: docs.output || undefined,
          memory: docs.memory && docs.memory.length ? docs.memory : undefined,
          example: docs.example || undefined,
          parameters: method.parameters && Object.keys(method.parameters).length
            ? method.parameters
            : undefined
        };
      })
  }));
};

/**
 * Check a flow document: it must parse, contain at least one step, and
 * only reference applications and methods that actually exist.
 *
 * @param {string} document - The generated markdown flow
 * @param {Array<Object>} catalogue - Applications, as returned by applicationsCatalogue
 * @returns {Array<string>} Problems found, empty when the document is good
 */
export const validateDocument = (document, catalogue) => {
  const parsed = markdownFlows.parse(document);
  const problems = parsed.errors.map(error => (
    typeof error.stepIndex === 'number'
      ? `step ${error.stepIndex + 1}: ${error.message}`
      : error.message
  ));

  if (!parsed.steps.length) {
    problems.push('the document has no ```step blocks, so there is nothing to run');
  }

  const known = new Map<string, Set<string>>(
    catalogue.map(app => [app.name, new Set((app.methods || []).map(method => method.name))])
  );

  parsed.steps.forEach((step, index) => {
    const label = `step ${index + 1}`;

    if (!step.application || !step.method) {
      problems.push(`${label}: both "application" and "method" are required`);
      return;
    }

    if (!known.has(step.application)) {
      problems.push(`${label}: unknown application "${step.application}"`);
      return;
    }

    if (!known.get(step.application)!.has(step.method)) {
      problems.push(`${label}: application "${step.application}" has no method "${step.method}"`);
    }
  });

  return problems;
};
