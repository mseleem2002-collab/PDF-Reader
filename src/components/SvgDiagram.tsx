import { ImageViewer } from './ImageViewer';
import React, { useId, useMemo, useState } from 'react';
import {
  AlertCircle,
  Download,
  Maximize2,
  RefreshCw,
} from 'lucide-react';

interface SvgDiagramProps {
  code: string;
  onRetryDiagram?: () => void;
}

const ALLOWED_SVG_TAGS = new Set([
  'svg',
  'g',
  'path',
  'rect',
  'circle',
  'ellipse',
  'line',
  'polyline',
  'polygon',
  'text',
  'tspan',
  'defs',
  'marker',
  'lineargradient',
  'radialgradient',
  'stop',
  'clippath',
  'title',
  'desc',
]);

const ALLOWED_SVG_ATTRS = new Set([
  'viewbox',
  'width',
  'height',
  'xmlns',
  'preserveaspectratio',
  'id',
  'class',
  'd',
  'x',
  'y',
  'x1',
  'y1',
  'x2',
  'y2',
  'cx',
  'cy',
  'r',
  'rx',
  'ry',
  'dx',
  'dy',
  'points',
  'transform',
  'fill',
  'fill-opacity',
  'fill-rule',
  'stroke',
  'stroke-width',
  'stroke-dasharray',
  'stroke-dashoffset',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-opacity',
  'opacity',
  'font-family',
  'font-size',
  'font-weight',
  'font-style',
  'text-anchor',
  'dominant-baseline',
  'letter-spacing',
  'marker-start',
  'marker-mid',
  'marker-end',
  'markerwidth',
  'markerheight',
  'refx',
  'refy',
  'orient',
  'markerunits',
  'offset',
  'stop-color',
  'stop-opacity',
  'gradientunits',
  'gradienttransform',
  'clip-path',
  'role',
  'aria-label',
]);

const UNSAFE_URL_PATTERN = /(?:javascript:|data:|vbscript:|https?:|\/\/)/i;

function sanitizeInlineSvg(raw: string): string | null {
  const trimmed = raw.trim();
  const svgStart = trimmed.search(/<svg[\s>]/i);
  const svgEnd = trimmed.toLowerCase().lastIndexOf('</svg>');
  if (svgStart < 0 || svgEnd < svgStart) return null;

  const snippet = trimmed.slice(svgStart, svgEnd + 6);

  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(snippet, 'image/svg+xml');
    if (doc.querySelector('parsererror')) return null;

    const root = doc.documentElement;
    if (!root || root.tagName.toLowerCase() !== 'svg') return null;

    const cleanNode = (node: Element): void => {
      const children = Array.from(node.children);
      for (const child of children) {
        const tag = child.tagName.toLowerCase();
        if (!ALLOWED_SVG_TAGS.has(tag)) {
          child.remove();
          continue;
        }
        cleanNode(child);
      }

      for (const attr of Array.from(node.attributes)) {
        const nameLower = attr.name.toLowerCase();
        const val = attr.value.trim();

        // Always strip event handlers, style tags/urls, and external URLs
        if (nameLower.startsWith('on') || !ALLOWED_SVG_ATTRS.has(nameLower)) {
          node.removeAttribute(attr.name);
          continue;
        }

        // Allow only local `#id` fragment references inside url(...)
        if (/url\s*\(/i.test(val)) {
          const safeLocalUrl = /^url\(\s*['"]?#[A-Za-z0-9_-]+['"]?\s*\)$/.test(val);
          if (!safeLocalUrl) {
            node.removeAttribute(attr.name);
            continue;
          }
        } else if (nameLower !== 'xmlns' && UNSAFE_URL_PATTERN.test(val)) {
          node.removeAttribute(attr.name);
          continue;
        }
      }
    };

    cleanNode(root);

    // Guarantee responsive viewBox sizing
    if (!root.getAttribute('viewBox')) {
      const w = parseFloat(root.getAttribute('width') || '600') || 600;
      const h = parseFloat(root.getAttribute('height') || '340') || 340;
      root.setAttribute('viewBox', `0 0 ${Math.round(w)} ${Math.round(h)}`);
    }
    root.removeAttribute('width');
    root.removeAttribute('height');
    root.setAttribute('xmlns', 'http://www.w3.org/2000/svg');

    return new XMLSerializer().serializeToString(root);
  } catch {
    return null;
  }
}

/**
 * Strictly sanitized responsive inline SVG schematic renderer for ```svg blocks.
 * Allowlists safe SVG geometry/text elements only (strips scripts, event handlers,
 * foreignObject, and external URLs), with interactive zoom and SVG download.
 */
/** Saved answers may hold a scrap of program code from Gemini's page instead of a drawing */
const isProgramCode = (code: string) => /^\s*<svg[^>]*?=\\"/.test(code);

export const SvgDiagram: React.FC<SvgDiagramProps> = React.memo((props) => (isProgramCode(props.code) ? null : <Drawing {...props} />));
SvgDiagram.displayName = 'SvgDiagram';

const Drawing: React.FC<SvgDiagramProps> = ({ code, onRetryDiagram }) => {
  const reactId = useId();
  const [isExpanded, setIsExpanded] = useState(false);

  const sanitizedSvg = useMemo(() => sanitizeInlineSvg(code), [code]);

  const handleDownloadSvg = () => {
    if (!sanitizedSvg) return;
    const blob = new Blob([sanitizedSvg], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `marginmd-schematic-${reactId.replace(/[^a-zA-Z0-9]/g, '') || 'figure'}.svg`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  if (!sanitizedSvg) {
    return (
      <div
        data-svg-fallback="true"
        className="my-2.5 rounded-xl border border-amber-300/80 bg-amber-50/75 p-3 text-xs text-amber-950 dark:border-amber-700/60 dark:bg-amber-950/35 dark:text-amber-100"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-start gap-2">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
            <div>
              <p className="font-semibold">SVG schematic could not be rendered</p>
              <p className="mt-0.5 text-[11px] opacity-85">
                The generated SVG markup was incomplete or invalid.
              </p>
            </div>
          </div>
          {onRetryDiagram && (
            <button
              type="button"
              data-svg-retry-btn="true"
              onClick={onRetryDiagram}
              className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-amber-600 px-2.5 py-1 text-[11px] font-semibold text-white transition-colors hover:bg-amber-700"
            >
              <RefreshCw className="h-3 w-3" />
              <span>Retry diagram</span>
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <>
      <div
        data-svg-diagram="true"
        className="my-2.5 overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]"
      >
        <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 select-none">
          <span className="text-[10.5px] font-semibold tracking-wide text-[var(--text-secondary)] uppercase">
            Visual Schematic
          </span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              data-svg-expand-btn="true"
              onClick={() => setIsExpanded(true)}
              title="Expand schematic with zoom"
              className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)]"
            >
              <Maximize2 className="h-3 w-3" />
              <span>Expand</span>
            </button>
            <button
              type="button"
              data-svg-download-btn="true"
              onClick={handleDownloadSvg}
              title="Download SVG schematic"
              className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)]"
            >
              <Download className="h-3 w-3" />
              <span>SVG</span>
            </button>
          </div>
        </div>

        <div className="overflow-x-auto bg-white p-3 dark:bg-[#141a21]">
          <button type="button" aria-label="Tap to zoom schematic" onClick={() => setIsExpanded(true)}
            data-svg-container="true"
            className="flex w-full cursor-zoom-in justify-center [&>svg]:h-auto [&>svg]:w-full [&>svg]:max-w-full"
            dangerouslySetInnerHTML={{ __html: sanitizedSvg }}
          />
        </div>
      </div>

      {isExpanded && sanitizedSvg && (
        <ImageViewer title="Visual Schematic" close={() => setIsExpanded(false)}
          actions={
            <button type="button" onClick={handleDownloadSvg} aria-label="Download SVG"
              className="inline-flex min-h-10 items-center gap-1 rounded-lg px-2 hover:bg-[var(--accent-soft)]">
              <Download size={16} /> SVG
            </button>
          }>
          <div className="size-full" dangerouslySetInnerHTML={{ __html: sanitizedSvg }} />
        </ImageViewer>
      )}
    </>
  );
};
