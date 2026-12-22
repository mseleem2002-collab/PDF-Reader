import React, { useEffect, useId, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  Download,
  Loader2,
  Maximize2,
  RefreshCw,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { sanitizeMedicalMarkdown } from '../lib/markdownSanitizer';
import type { ThemeMode } from '../types';

interface MermaidDiagramProps {
  code: string;
  theme: ThemeMode;
  onRetryDiagram?: () => void;
}

// Serialize mermaid.initialize + mermaid.render calls so concurrent diagrams never race global config
let mermaidRenderQueue: Promise<unknown> = Promise.resolve();
let mermaidRenderCounter = 0;

function detectDiagramLabel(cleaned: string): string {
  const firstLine = cleaned.split('\n').find((l) => l.trim().length > 0)?.trim().toLowerCase() ?? '';
  if (firstLine.startsWith('mindmap')) return 'Mindmap';
  if (firstLine.startsWith('timeline')) return 'Timeline';
  if (firstLine.startsWith('statediagram')) return 'State Diagram';
  if (firstLine.startsWith('sequencediagram')) return 'Sequence Diagram';
  if (firstLine.startsWith('flowchart') || firstLine.startsWith('graph')) return 'Diagram';
  return 'Visual Figure';
}

/**
 * Cleans common LLM Mermaid syntax slips before handing to mermaid.render:
 * - Converts any stray `$...$` LaTeX tokens into plain Unicode (no `*...*` italics inside Mermaid)
 * - Scopes flowchart node auto-quoting strictly to `flowchart` / `graph` diagrams so
 *   `mindmap`, `timeline`, `stateDiagram-v2`, and `sequenceDiagram` syntax stays 100% intact.
 */
function sanitizeMermaidCode(raw: string): string {
  let text = raw.replace(/\r\n/g, '\n').trim();

  // Strip accidental fence wrapper if present
  text = text.replace(/^```(?:mermaid)?\s*/i, '').replace(/\s*```$/, '').trim();

  // Convert any stray inline LaTeX symbols (`$\beta$` -> `β`, `$APC$` -> `APC`)
  if (text.includes('$')) {
    text = sanitizeMedicalMarkdown(text).replace(/\*([A-Za-z][A-Za-z0-9-]{0,12})\*/g, '$1');
    text = text.replace(/\$/g, '');
  }

  // Normalize `<br>` variants to clean `<br/>`
  text = text.replace(/<br\s*\/?>/gi, '<br/>');

  const firstDirective =
    text.split('\n').find((l) => l.trim().length > 0 && !l.trim().startsWith('%%'))?.trim().toLowerCase() ??
    '';
  const isFlowchart = firstDirective.startsWith('flowchart') || firstDirective.startsWith('graph');

  if (isFlowchart) {
    // Auto-quote unquoted `ID[Label with (parens) or : symbols]` -> `ID["Label"]`
    // Skip stadium `([...])`, subroutine `[[...]]`, cylinder `[(...)]`, or already-quoted `["..."]`
    text = text.replace(
      /(\b[A-Za-z][A-Za-z0-9_-]*)\[(?!\[|\(|"|\/|\\)([^\]\n"]+)\]/g,
      (_full, id: string, label: string) => {
        const cleaned = label.replace(/"/g, "'").trim();
        return `${id}["${cleaned}"]`;
      }
    );

    // Auto-quote unquoted diamond decision nodes `ID{Label with ? or ()}` -> `ID{"Label"}`
    text = text.replace(
      /(\b[A-Za-z][A-Za-z0-9_-]*)\{(?!\{|")([^}\n"]+)\}/g,
      (_full, id: string, label: string) => {
        const cleaned = label.replace(/"/g, "'").trim();
        return `${id}{"${cleaned}"}`;
      }
    );

    text = text.replace(/^(flowchart\s+\w+|graph\s+\w+)\s*;+$/gm, '$1');
  }

  return text;
}

async function renderMermaidSvg(code: string, theme: ThemeMode): Promise<{ svg: string; label: string }> {
  const cleaned = sanitizeMermaidCode(code);
  if (!cleaned) {
    throw new Error('Empty Mermaid diagram');
  }

  const label = detectDiagramLabel(cleaned);

  const run = async (): Promise<{ svg: string; label: string }> => {
    // Dynamically import mermaid ONLY when a diagram actually needs rendering
    const { default: mermaid } = await import('mermaid');
    mermaid.initialize({
      startOnLoad: false,
      suppressErrorRendering: true,
      securityLevel: 'strict',
      theme: theme === 'dark' ? 'dark' : 'base',
      themeVariables:
        theme === 'dark'
          ? {
              primaryColor: '#1e293b',
              primaryTextColor: '#e2e8f0',
              primaryBorderColor: '#2dd4bf',
              lineColor: '#94a3b8',
              secondaryColor: '#17212b',
              tertiaryColor: '#0f172a',
              fontFamily: 'Inter, -apple-system, BlinkMacSystemFont, sans-serif',
              fontSize: '13px',
            }
          : {
              primaryColor: '#f0fdfa',
              primaryTextColor: '#171b20',
              primaryBorderColor: '#0f766e',
              lineColor: '#535c66',
              secondaryColor: '#f7f5f0',
              tertiaryColor: '#ffffff',
              fontFamily: 'Inter, -apple-system, BlinkMacSystemFont, sans-serif',
              fontSize: '13px',
            },
      flowchart: {
        curve: 'basis',
        htmlLabels: true,
        useMaxWidth: true,
        padding: 12,
      },
      sequence: {
        useMaxWidth: true,
        wrap: true,
      },
      mindmap: {
        useMaxWidth: true,
        padding: 12,
      },
      timeline: {
        useMaxWidth: true,
      },
    });

    mermaidRenderCounter += 1;
    const renderId = `marginmd-mmd-${mermaidRenderCounter}`;
    const { svg } = await mermaid.render(renderId, cleaned);
    return { svg, label };
  };

  const resultPromise = mermaidRenderQueue.then(run, run);
  mermaidRenderQueue = resultPromise.catch(() => {});
  return resultPromise;
}

export const MermaidDiagram: React.FC<MermaidDiagramProps> = React.memo(
  ({ code, theme, onRetryDiagram }) => {
    const reactId = useId();
    const [svg, setSvg] = useState<string | null>(null);
    const [figureLabel, setFigureLabel] = useState<string>('Visual Figure');
    const [renderState, setRenderState] = useState<'loading' | 'ready' | 'error'>('loading');
    const [isExpanded, setIsExpanded] = useState(false);
    const [zoom, setZoom] = useState(1);

    useEffect(() => {
      let cancelled = false;
      void renderMermaidSvg(code, theme)
        .then((res) => {
          if (cancelled) return;
          setSvg(res.svg);
          setFigureLabel(res.label);
          setRenderState('ready');
        })
        .catch(() => {
          if (cancelled) return;
          setSvg(null);
          setRenderState('error');
        });
      return () => {
        cancelled = true;
      };
    }, [code, theme]);

    const openPreview = () => {
      setZoom(1);
      setIsExpanded(true);
    };

    useEffect(() => {
      if (!isExpanded) return;
      const close = (event: KeyboardEvent) => {
        if (event.key === 'Escape') setIsExpanded(false);
      };
      window.addEventListener('keydown', close);
      return () => window.removeEventListener('keydown', close);
    }, [isExpanded]);

    const handleDownloadSvg = () => {
      if (!svg) return;
      const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `marginmd-figure-${reactId.replace(/[^a-zA-Z0-9]/g, '') || 'diagram'}.svg`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    };

    if (renderState === 'error') {
      return (
        <div
          data-mermaid-fallback="true"
          className="my-2.5 rounded-xl border border-amber-300/80 bg-amber-50/75 p-3 text-xs text-amber-950 dark:border-amber-700/60 dark:bg-amber-950/35 dark:text-amber-100"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-start gap-2">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
              <div>
                <p className="font-semibold">Diagram syntax could not be rendered</p>
                <p className="mt-0.5 text-[11px] opacity-85">
                  The AI generated a diagram with unsupported Mermaid syntax.
                </p>
              </div>
            </div>
            {onRetryDiagram && (
              <button
                type="button"
                data-mermaid-retry-btn="true"
                onClick={onRetryDiagram}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-amber-600 px-2.5 py-1 text-[11px] font-semibold text-white transition-colors hover:bg-amber-700"
              >
                <RefreshCw className="h-3 w-3" />
                <span>Retry diagram</span>
              </button>
            )}
          </div>
          <pre className="mt-2 max-h-56 overflow-auto whitespace-pre-wrap select-text"><code>{code}</code></pre>
        </div>
      );
    }

    return (
      <>
        <div
          data-mermaid-diagram="true"
          data-diagram-kind={figureLabel.toLowerCase()}
          className="my-2.5 overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]"
        >
          {/* Compact Figure Toolbar */}
          <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 select-none">
            <span className="text-[10.5px] font-semibold tracking-wide text-[var(--text-secondary)] uppercase">
              {figureLabel}
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                data-mermaid-expand-btn="true"
                disabled={renderState !== 'ready'}
                onClick={openPreview}
                title="Expand diagram fullscreen with zoom"
                className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-40"
              >
                <Maximize2 className="h-3 w-3" />
                <span>Tap to zoom</span>
              </button>
              <button
                type="button"
                data-mermaid-download-btn="true"
                disabled={renderState !== 'ready'}
                onClick={handleDownloadSvg}
                title="Download SVG figure"
                className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-40"
              >
                <Download className="h-3 w-3" />
                <span>SVG</span>
              </button>
            </div>
          </div>

          {/* Diagram Body */}
          <div className="overflow-x-auto p-3">
            {renderState === 'loading' || !svg ? (
              <div className="flex items-center justify-center gap-2 py-6 text-xs text-[var(--text-muted)]">
                <Loader2 className="h-4 w-4 animate-spin text-[var(--accent)]" />
                <span>Rendering diagram…</span>
              </div>
            ) : (
              <button
                type="button"
                data-mermaid-svg-container="true"
                aria-label="Tap to zoom diagram"
                onClick={openPreview}
                className="mermaid-svg-wrapper flex w-full min-w-0 cursor-zoom-in justify-center [&>svg]:h-auto [&>svg]:max-w-full"
                dangerouslySetInnerHTML={{ __html: svg }}
              />
            )}
          </div>
        </div>

        {/* Fullscreen Zoom Modal */}
        {isExpanded && svg && createPortal(
          <div
            data-mermaid-modal="true"
            role="dialog"
            aria-modal="true"
            aria-label={`Expanded ${figureLabel}`}
            className="fixed inset-0 z-[9999] flex flex-col bg-black/75 p-3 sm:p-6"
            onClick={() => setIsExpanded(false)}
          >
            <div
              className="mx-auto flex h-full w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-4 py-2.5">
                <span className="text-xs font-semibold text-[var(--text-primary)]">
                  {figureLabel}
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setZoom((z) => Math.max(0.6, Number((z - 0.2).toFixed(2))))}
                    aria-label="Zoom out diagram"
                    className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  >
                    <ZoomOut className="h-3.5 w-3.5" />
                  </button>
                  <span className="min-w-[44px] text-center font-mono-code text-[11px] text-[var(--text-primary)]">
                    {Math.round(zoom * 100)}%
                  </span>
                  <button
                    type="button"
                    onClick={() => setZoom((z) => Math.min(2.6, Number((z + 0.2).toFixed(2))))}
                    aria-label="Zoom in diagram"
                    className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  >
                    <ZoomIn className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadSvg}
                    className="ml-1 inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">Download SVG</span>
                  </button>
                  <button
                    type="button"
                    data-mermaid-modal-close="true"
                    onClick={() => setIsExpanded(false)}
                    aria-label="Close expanded diagram"
                    className="ml-1 rounded-md p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>
              <div className="flex-1 overflow-auto p-6">
                <div
                  className="mx-auto inline-block min-w-full origin-top-left transition-transform duration-150"
                  style={{ transform: `scale(${zoom})` }}
                  dangerouslySetInnerHTML={{ __html: svg }}
                />
              </div>
            </div>
          </div>,
          document.body
        )}
      </>
    );
  }
);

MermaidDiagram.displayName = 'MermaidDiagram';
