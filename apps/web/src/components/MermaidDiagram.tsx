import { useEffect, useId, useState } from 'react';
import { Spinner } from './ui';

/**
 * Renders ```mermaid fences locally with the bundled mermaid engine — no
 * CDN, no network. Parse failures fall back to a labeled code view so a bad
 * diagram never breaks the chat transcript.
 */

type MermaidModule = typeof import('mermaid');

let mermaidPromise: Promise<MermaidModule> | null = null;

function loadMermaid(): Promise<MermaidModule> {
  mermaidPromise ??= import('mermaid').then((mermaid) => {
    mermaid.default.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      theme: 'dark',
      fontFamily: 'ui-monospace, Consolas, monospace',
    });
    return mermaid;
  });
  return mermaidPromise;
}

export function MermaidDiagram({ code }: { code: string }) {
  const reactId = useId();
  const diagramId = `mmd-${reactId.replace(/[^a-zA-Z0-9]/g, '')}`;
  const [svg, setSvg] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    setSvg(null);
    setFailed(false);
    loadMermaid()
      .then(async (mermaid) => {
        const { svg: rendered } = await mermaid.default.render(diagramId, code);
        if (alive) {
          setSvg(rendered);
        }
      })
      .catch(() => {
        if (alive) {
          setFailed(true);
        }
      });
    return () => {
      alive = false;
    };
  }, [code, diagramId]);

  if (failed) {
    return (
      <div className="overflow-hidden rounded border border-term-border bg-term-panel" data-testid="mermaid-fallback">
        <p className="border-b border-term-border px-2 py-1 text-[11px] uppercase tracking-wider text-term-user">
          diagram source (render failed — check mermaid syntax)
        </p>
        <pre className="overflow-auto p-3 text-[12px] leading-relaxed text-term-muted">
          <code>{code}</code>
        </pre>
      </div>
    );
  }

  if (svg === null) {
    return (
      <div className="rounded border border-term-border bg-term-panel px-3 py-2" data-testid="mermaid-loading">
        <Spinner label="Rendering diagram…" />
      </div>
    );
  }

  return (
    <div
      className="overflow-auto rounded border border-term-border bg-term-panel p-3"
      data-testid="mermaid-diagram"
      // mermaid `securityLevel: 'strict'` sanitizes the SVG it produces; the
      // string rendered here comes exclusively from that local engine.
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}
