import React from 'react';
import { RotateCcw } from 'lucide-react';
import {
  CURATED_HIGHLIGHT_SWATCHES,
  resolveHighlightLevelStyle,
  type ResolvedHighlightStyle,
} from '../lib/hierarchy';
import { getDefaultHighlightPalette } from '../lib/settings';
import type { HighlightPaletteSettings, NestedAccentStyle } from '../types';

interface HighlightPaletteEditorProps {
  palette: HighlightPaletteSettings;
  onChange: (next: HighlightPaletteSettings) => void;
}

const LEVEL_META = [
  { depth: 0, code: 'L0', title: 'Base Highlight', subtitle: 'Primary passage highlight' },
  { depth: 1, code: 'L1', title: 'Nested Level 1', subtitle: 'Highlight inside L0' },
  { depth: 2, code: 'L2', title: 'Nested Level 2', subtitle: 'Highlight inside L1' },
  { depth: 3, code: 'L3', title: 'Nested Level 3', subtitle: 'Highlight inside L2' },
] as const;

function buildPreviewSpanStyle(resolved: ResolvedHighlightStyle): React.CSSProperties {
  const { color, nestedAccent, showNestedAccent } = resolved;
  const strokeW = Math.max(1.25, Number((1.5 * nestedAccent.borderContrast).toFixed(2)));
  const style: React.CSSProperties = {
    // Paint opaque white first inside nested spans to mirror SVG mask punch-outs on the live PDF page 1:1
    backgroundImage: `linear-gradient(${color.fill}, ${color.fill})`,
    backgroundColor: '#ffffff',
    borderRadius: resolved.depth >= 1 ? '3px' : '2px',
    padding: '1px 2px',
    boxDecorationBreak: 'clone',
    WebkitBoxDecorationBreak: 'clone',
  };

  if (showNestedAccent) {
    if (nestedAccent.style === 'underline') {
      style.borderBottom = `${strokeW}px solid ${color.accent}`;
      style.paddingBottom = '1px';
    } else if (nestedAccent.style === 'border') {
      style.boxShadow = `inset 0 0 0 ${Math.max(1, strokeW * 0.75)}px ${color.accent}`;
    } else if (nestedAccent.style === 'ring') {
      style.boxShadow = `0 0 0 ${Math.max(1.25, strokeW * 0.85)}px ${color.accent}`;
    }
  }
  return style;
}

const LevelMicroTag: React.FC<{ code: string; accent: string }> = ({ code, accent }) => (
  <span
    aria-hidden="true"
    className="mr-1 inline-block rounded-[3px] px-1 py-[0.5px] align-baseline font-mono-code text-[8.5px] font-bold leading-none text-white select-none"
    style={{ backgroundColor: accent }}
  >
    {code}
  </span>
);

export const HighlightPaletteEditor: React.FC<HighlightPaletteEditorProps> = ({
  palette,
  onChange,
}) => {
  const styles = LEVEL_META.map((lvl) => resolveHighlightLevelStyle(lvl.depth, palette));
  const s0 = styles[0];
  const s1 = styles[1];
  const s2 = styles[2];
  const s3 = styles[3];

  const updateColorAt = (
    idx: number,
    patch: Partial<{ hex: string; semanticLabel: string; opacity: number; name: string }>
  ) => {
    const nextColors = palette.colors.map((c, i) => (i === idx ? { ...c, ...patch } : c));
    onChange({
      ...palette,
      colors: nextColors,
      ...(idx === 0 && typeof patch.opacity === 'number'
        ? { nestedOpacity: patch.opacity }
        : {}),
    });
  };

  const handleResetPalette = () => {
    onChange(getDefaultHighlightPalette());
  };

  const nestedAccentEnabled = Boolean(palette.nestedAccentEnabled);
  const nestedAccentStyle: NestedAccentStyle =
    palette.nestedAccentStyle === 'border' ||
    palette.nestedAccentStyle === 'ring' ||
    palette.nestedAccentStyle === 'underline'
      ? palette.nestedAccentStyle
      : 'underline';

  return (
    <div
      id="highlight-palette-editor"
      className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-xs font-semibold text-[var(--text-primary)]">
            Highlight &amp; Nested Highlight Palette
          </p>
          <p className="text-[11px] text-[var(--text-muted)]">
            Customize base (<span className="font-mono-code">L0</span>) and nested (
            <span className="font-mono-code">L1–L3</span>) colors, opacities, and nested accents.
          </p>
        </div>
        <button
          type="button"
          id="palette-reset-defaults-btn"
          onClick={handleResetPalette}
          className="inline-flex items-center gap-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-1 text-[10.5px] font-medium text-[var(--text-secondary)] hover:border-amber-500 hover:text-amber-600"
        >
          <RotateCcw className="h-3 w-3" />
          Reset to defaults
        </button>
      </div>

      {/* Sticky Live "Model Piece" Miniature Medical Textbook Page Card */}
      <div
        id="palette-model-piece-preview"
        className="sticky top-0 z-10 rounded-xl border border-black/12 bg-white p-3.5 text-[#171b20] shadow-[0_6px_18px_rgba(15,23,42,0.08)]"
      >
        <div className="mb-2 flex items-center justify-between border-b border-neutral-200/90 pb-1.5 text-[9.5px] font-semibold tracking-wider text-neutral-500 uppercase">
          <span>Cardiology · Infective Endocarditis (Live Preview)</span>
          <span className="font-mono-code text-neutral-400">p. 142</span>
        </div>

        <p
          className="font-serif-brand text-[13px] leading-[1.72] text-[#171b20]"
          style={{ colorScheme: 'only light' }}
        >
          In subacute native-valve endocarditis,{' '}
          <span data-preview-level="0" style={buildPreviewSpanStyle(s0)}>
            <LevelMicroTag code="L0" accent={s0.color.accent} />
            empiric antimicrobial therapy should only begin after three blood-culture sets are drawn
            from separate venipuncture sites, while{' '}
            <span data-preview-level="1" style={buildPreviewSpanStyle(s1)}>
              <LevelMicroTag code="L1" accent={s1.color.accent} />
              urgent surgery is indicated for acute severe aortic regurgitation causing{' '}
              <span data-preview-level="2" style={buildPreviewSpanStyle(s2)}>
                <LevelMicroTag code="L2" accent={s2.color.accent} />
                refractory heart failure or{' '}
                <span data-preview-level="3" style={buildPreviewSpanStyle(s3)}>
                  <LevelMicroTag code="L3" accent={s3.color.accent} />
                  aortic root abscess with new PR prolongation
                </span>
              </span>
            </span>{' '}
            on serial ECGs.
          </span>
        </p>

        {/* Compact legend showing exact live opacity readouts */}
        <div className="mt-2.5 flex flex-wrap items-center gap-2 border-t border-neutral-200/80 pt-1.5 text-[10px] text-neutral-600">
          {LEVEL_META.map((lvl, idx) => {
            const st = styles[idx];
            const sem = palette.colors[idx]?.semanticLabel?.trim();
            return (
              <span key={lvl.code} className="inline-flex items-center gap-1">
                <span
                  className="inline-block h-2.5 w-2.5 rounded-[3px] border border-black/15"
                  style={{ backgroundColor: st.color.fill }}
                />
                <span className="font-mono-code font-semibold text-neutral-800">{lvl.code}</span>
                {sem && <span className="text-neutral-500">{sem}</span>}
                <span className="font-mono-code text-[9.5px] text-neutral-400">
                  {Math.round(st.color.groupOpacity * 100)}%
                </span>
              </span>
            );
          })}
        </div>
      </div>

      {/* Per-Level Palette Editors (L0, L1, L2, L3) */}
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        {LEVEL_META.map((lvl, idx) => {
          const cfg = palette.colors[idx] ?? getDefaultHighlightPalette().colors[idx];
          const resolved = styles[idx];
          const opacityPct = Math.round(
            (typeof cfg.opacity === 'number' ? cfg.opacity : palette.nestedOpacity) * 100
          );

          return (
            <div
              key={lvl.code}
              data-palette-level-card={lvl.code}
              className="space-y-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5 text-xs"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-1.5">
                  <span
                    className="inline-flex h-5 items-center rounded px-1.5 font-mono-code text-[10px] font-bold text-white"
                    style={{ backgroundColor: resolved.color.accent }}
                  >
                    {lvl.code}
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-[11.5px] font-semibold text-[var(--text-primary)]">
                      {lvl.title}
                    </p>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  <span className="font-mono-code text-[10px] uppercase text-[var(--text-muted)]">
                    {cfg.hex}
                  </span>
                  <input
                    type="color"
                    aria-label={`${lvl.code} highlight color`}
                    value={cfg.hex}
                    onChange={(e) => updateColorAt(idx, { hex: e.target.value })}
                    className="h-6 w-7 cursor-pointer rounded border border-[var(--border-subtle)] bg-transparent p-0"
                  />
                </div>
              </div>

              {/* Editable semantic tag */}
              <input
                type="text"
                value={cfg.semanticLabel}
                onChange={(e) => updateColorAt(idx, { semanticLabel: e.target.value })}
                placeholder={`${lvl.code} label (e.g. Key Fact)`}
                className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2 py-1 text-[11px] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
              />

              {/* Curated study-friendly quick swatches */}
              <div className="flex flex-wrap items-center gap-1">
                {CURATED_HIGHLIGHT_SWATCHES.map((sw) => {
                  const selected = cfg.hex.trim().toLowerCase() === sw.hex.toLowerCase();
                  return (
                    <button
                      key={sw.hex}
                      type="button"
                      title={sw.name}
                      aria-label={`Set ${lvl.code} to ${sw.name}`}
                      onClick={() => updateColorAt(idx, { hex: sw.hex, name: sw.name })}
                      className={`h-4 w-4 rounded-full border transition-transform hover:scale-110 ${
                        selected
                          ? 'scale-110 border-[var(--text-primary)] ring-1 ring-[var(--text-primary)]'
                          : 'border-black/15'
                      }`}
                      style={{ backgroundColor: sw.hex }}
                    />
                  );
                })}
              </div>

              {/* Per-level opacity slider (10%–75%) */}
              <label className="block space-y-0.5 text-[10.5px] text-[var(--text-secondary)]">
                <div className="flex items-center justify-between">
                  <span>Opacity</span>
                  <span className="font-mono-code font-semibold text-[var(--text-primary)]">
                    {opacityPct}%
                  </span>
                </div>
                <input
                  type="range"
                  aria-label={`${lvl.code} opacity`}
                  min={10}
                  max={75}
                  step={1}
                  value={opacityPct}
                  onChange={(e) =>
                    updateColorAt(idx, { opacity: Number(e.target.value) / 100 })
                  }
                  className="w-full accent-[#0f766e]"
                />
              </label>
            </div>
          );
        })}
      </div>

      {/* Nested Accent Controls (L1–L3) */}
      <div className="space-y-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="font-semibold text-[var(--text-primary)]">
              Nested Highlight Accent (<span className="font-mono-code">L1–L3</span>)
            </p>
            <p className="text-[10.5px] text-[var(--text-muted)]">
              Adds a crisp visual cue to nested highlights so they stand out cleanly over{' '}
              <span className="font-mono-code">L0</span>.
            </p>
          </div>

          <button
            id="palette-nested-accent-toggle"
            type="button"
            role="switch"
            aria-checked={nestedAccentEnabled}
            aria-label="Enable nested highlight accent"
            onClick={() =>
              onChange({
                ...palette,
                nestedAccentEnabled: !nestedAccentEnabled,
              })
            }
            className={`relative inline-flex h-5 w-11 shrink-0 items-center rounded-full border transition-colors ${
              nestedAccentEnabled
                ? 'border-[#0f766e] bg-[#0f766e]'
                : 'border-[var(--border-strong)] bg-[var(--bg-subtle)]'
            }`}
          >
            <span
              className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-xs transition-transform ${
                nestedAccentEnabled ? 'translate-x-6' : 'translate-x-0.5'
              }`}
            />
          </button>
        </div>

        <div className="grid grid-cols-1 gap-2.5 pt-1 sm:grid-cols-2">
          <div className="space-y-1">
            <span className="block text-[10.5px] text-[var(--text-muted)]">Accent Style</span>
            <div
              role="group"
              aria-label="Nested accent style"
              className={`grid grid-cols-3 rounded-lg bg-[var(--bg-subtle)] p-0.5 text-[11px] ${
                nestedAccentEnabled ? '' : 'opacity-50'
              }`}
            >
              {(
                [
                  { id: 'underline', label: 'Underline' },
                  { id: 'border', label: 'Border' },
                  { id: 'ring', label: 'Ring' },
                ] as const
              ).map((opt) => {
                const active = nestedAccentStyle === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={!nestedAccentEnabled}
                    aria-pressed={active}
                    onClick={() => onChange({ ...palette, nestedAccentStyle: opt.id })}
                    className={`rounded-md px-2 py-1 font-medium transition-colors ${
                      active
                        ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          <label
            className={`space-y-1 text-[10.5px] text-[var(--text-secondary)] ${
              nestedAccentEnabled ? '' : 'opacity-50'
            }`}
          >
            <div className="flex items-center justify-between">
              <span>Accent Weight</span>
              <span className="font-mono-code font-semibold text-[var(--text-primary)]">
                {palette.borderContrast.toFixed(1)}×
              </span>
            </div>
            <input
              type="range"
              disabled={!nestedAccentEnabled}
              min={0.5}
              max={2}
              step={0.5}
              value={palette.borderContrast}
              onChange={(e) =>
                onChange({ ...palette, borderContrast: Number(e.target.value) })
              }
              className="w-full accent-[#0f766e]"
            />
          </label>
        </div>
      </div>
    </div>
  );
};
