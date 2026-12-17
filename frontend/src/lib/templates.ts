import { stringify } from 'yaml';

// The editor renders the title from frontmatter. Leave the body ready to write.
export const newFlowTemplate = (title: string) => `---\n${stringify({ title })}---\n\n`;
