import { isValidElement, memo, type ReactNode } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { MermaidDiagram } from './MermaidDiagram';

/**
 * Markdown renderer for interviewer turns: GFM tables/lists, fenced code
 * blocks with a language badge, and ```mermaid fences rendered locally via
 * the bundled mermaid engine. Raw HTML is never rendered (react-markdown
 * default), so assistant content cannot inject markup.
 */

function languageOf(className: string | undefined): string | null {
  const match = /language-([a-zA-Z0-9_+-]+)/.exec(className ?? '');
  return match?.[1] ?? null;
}

function PreOverride({ children }: { children?: ReactNode }) {
  const first = Array.isArray(children) ? children[0] : children;
  const className = isValidElement(first) ? ((first.props as { className?: unknown }).className as string | undefined) : undefined;
  if (languageOf(className) === 'mermaid') {
    // Mermaid renders its own container; never wrap it in <pre>.
    return <>{children}</>;
  }
  return <pre className="overflow-auto rounded border border-term-border bg-term-panel p-3 text-[12.5px] leading-relaxed">{children}</pre>;
}

function CodeOverride({ className, children }: { className?: string; children?: ReactNode }) {
  const language = languageOf(className);
  if (language === 'mermaid') {
    return <MermaidDiagram code={String(children).replace(/\n$/, '')} />;
  }
  if (language !== null) {
    return (
      <span className="my-0 block">
        <span className="mb-1 block text-[10.5px] uppercase tracking-wider text-term-muted">{language}</span>
        <code className={className}>{children}</code>
      </span>
    );
  }
  // Block code without a language tag still arrives here when inside <pre>;
  // inline code is distinguished by the absence of newlines.
  const isBlock = typeof children === 'string' && children.includes('\n');
  return <code className={isBlock ? '' : 'inline-code'}>{children}</code>;
}

export const MarkdownRenderer = memo(function MarkdownRenderer({ content }: { content: string }) {
  return (
    <div className="md-body">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          pre: PreOverride,
          code: CodeOverride,
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
});
