import { useEffect, useState } from 'react';

import CodeBlock from '@/components/shared/CodeBlock';
import { useTheme } from '@/context/ThemeContext';

export default function MermaidDiagram({ source }: { source: string }) {
  const { theme } = useTheme();
  const [image, setImage] = useState<{ src: string; width: number } | null>();

  useEffect(() => {
    let cancelled = false;
    async function draw() {
      try {
        const { render } = await import('mermaid');
        if (cancelled) return;
        const { svg, width } = await render('diagram', source, {
          config: { theme: theme === 'dark' ? 'dark' : 'default' },
        });
        // Keep SVG styles and IDs isolated from the document and other diagrams.
        if (!cancelled) setImage({ src: `data:image/svg+xml,${encodeURIComponent(svg)}`, width });
      } catch {
        if (!cancelled) setImage(null);
      }
    }
    void draw();
    return () => { cancelled = true; };
  }, [source, theme]);

  if (image === undefined) return <p role="status">Rendering diagram…</p>;
  if (image === null) {
    return (
      <>
        <p className="text-muted-foreground">Couldn’t render this Mermaid diagram.</p>
        <CodeBlock code={source} className="my-2" />
      </>
    );
  }
  return (
    <img
      className="mx-auto my-2"
      src={image.src}
      width={image.width}
      alt={`Mermaid diagram: ${source}`}
      draggable={false}
      onError={() => setImage(null)}
    />
  );
}
