import React from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Info, Lightbulb, MessageSquareWarning, OctagonAlert, TriangleAlert } from 'lucide-react';

import { cn } from '@/lib/utils';
import MermaidDiagram from '@/components/shared/MermaidDiagram';
import CodeBlock from '@/components/shared/CodeBlock';
import remarkCallouts, { type CalloutType } from '@/lib/remark-callouts';

const CALLOUT_ICONS: Record<CalloutType, React.ComponentType<{ className?: string }>> = {
  note: Info,
  tip: Lightbulb,
  important: MessageSquareWarning,
  warning: TriangleAlert,
  caution: OctagonAlert,
};

function MarkdownPre({ children }: { children?: React.ReactNode }) {
  const code = React.Children.toArray(children)[0];
  if (!React.isValidElement<React.ComponentProps<'code'>>(code)) return <pre>{children}</pre>;

  const language = /(?:^|\s)language-(\S+)/.exec(code.props.className || '')?.[1];
  const content = String(code.props.children ?? '').replace(/\n$/, '');
  if (language?.toLowerCase() === 'mermaid') {
    return <MermaidDiagram key={content} source={content} />;
  }
  return <CodeBlock code={content} language={language} className="my-2" />;
}

/**
 * Markdown renderer for flow prose and application READMEs.
 * Mermaid fences become diagrams, other code uses Prism, and GitHub-style
 * `> [!NOTE]` blockquotes are rendered as callouts.
 */
export function Markdown({ children, className }: { children?: any; className?: string }) {
  return (
    <div className={cn('markdown-body', className)}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkCallouts]}
        components={{
          pre: MarkdownPre,
          table({ node: _node, ...props }) {
            return <div className="overflow-x-auto"><table {...props} /></div>;
          },
          // Prose here is a flow or a README, never a page of the app, so
          // every link is outbound and opens in a new tab.
          a({ children: linkChildren, node: _node, href, ...props }) {
            return (
              <a {...props} href={href} target="_blank" rel="noreferrer">
                {linkChildren}
              </a>
            );
          },
          // remark-callouts turns `> [!NOTE]` blockquotes into divs carrying
          // the callout type; every other div renders as-is.
          div({ children: divChildren, node: _node, ...props }) {
            const type = (props as any)['data-callout'] as CalloutType | undefined;
            if (!type || !CALLOUT_ICONS[type]) return <div {...props}>{divChildren}</div>;

            const Icon = CALLOUT_ICONS[type];
            const title = (props as any)['data-callout-title'] as string;
            return (
              <div {...props} className={cn('markdown-callout', (props as any).className)}>
                <p className="markdown-callout-title">
                  <Icon className="markdown-callout-icon" />
                  {title}
                </p>
                {divChildren}
              </div>
            );
          },
        }}
      >
        {children || ''}
      </ReactMarkdown>
    </div>
  );
}

export default Markdown;
