import React from 'react';
import { getDepthColorToken } from '../lib/hierarchy';
import { lookBand, PLAIN_COLORS } from '../lib/plainHighlights';
import type { HighlightLook, PreferencesConfig } from '../types';

type Looks = PreferencesConfig['highlightLooks'];

const Sample: React.FC<{ look: HighlightLook; color: string }> = ({ look, color }) => (
  <span
    className="px-0.5 font-serif-brand text-[13px] text-[#171b20]"
    style={{
      backgroundImage: `linear-gradient(transparent ${lookBand(look).top * 100}%, color-mix(in srgb, ${color} 60%, white) ${lookBand(look).top * 100}%)`,
    }}
  >
    sample words
  </span>
);

/** How each kind of highlight is drawn: over the whole words, or only along their lower half. */
export const HighlightLooks: React.FC<{ prefs: PreferencesConfig; onChange: (looks: Looks) => void }> = ({
  prefs,
  onChange,
}) => {
  const looks = prefs.highlightLooks;
  const kinds = [
    { id: 'ai', title: 'AI highlights', hint: 'Open a chat when tapped', color: getDepthColorToken(0).solidFill },
    { id: 'plain', title: 'Plain highlights', hint: 'Your own marks, without a chat', color: PLAIN_COLORS[0][1] },
  ] as const;
  return (
    <div
      id="highlight-looks"
      className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3.5 text-xs"
    >
      <div>
        <p className="font-semibold text-[var(--text-primary)]">Look of each kind of highlight</p>
        <p className="text-[11px] text-[var(--text-muted)]">
          If both look the same, AI highlights still have a badge in the margin.
        </p>
      </div>
      {kinds.map((kind) => (
        <div key={kind.id} className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="font-medium text-[var(--text-primary)]">{kind.title}</p>
            <p className="text-[11px] text-[var(--text-muted)]">{kind.hint}</p>
          </div>
          <div role="group" aria-label={kind.title} className="flex gap-2">
            {(['block', 'band'] as const).map((look) => (
              <button
                key={look}
                type="button"
                data-look={`${kind.id}-${look}`}
                aria-pressed={looks[kind.id] === look}
                onClick={() => onChange({ ...looks, [kind.id]: look })}
                className={`min-h-11 rounded-lg border bg-white px-3 py-1 text-[#171b20] ${
                  looks[kind.id] === look ? 'border-[var(--accent)] ring-2 ring-[var(--accent)]' : 'border-black/15'
                }`}
              >
                <Sample look={look} color={kind.color} />
                <span className="block text-[10.5px]">{look === 'block' ? 'Full' : 'Lower half'}</span>
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
};
