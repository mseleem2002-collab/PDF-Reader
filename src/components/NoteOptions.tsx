import React from 'react';
import { AMBER } from '../lib/bookNotes';
import type { NoteSettings } from '../types';
import { SizeSlider } from './InkFormat';
import { NoteMarkIcon } from './NoteMarkIcon';

function Choice<T extends string | boolean>({ label, hint, id, value, options, onChange }: {
  label: string;
  hint: string;
  id: string;
  value: T;
  options: ReadonlyArray<readonly [value: T, label: string]>;
  onChange: (value: T) => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="min-w-0 flex-1 basis-52">
        <p className="font-medium text-[var(--text-primary)]">{label}</p>
        <p className="text-[11px] text-[var(--text-muted)]">{hint}</p>
      </div>
      <div role="group" aria-label={label} className="flex rounded-lg bg-[var(--bg-surface)] p-0.5 ring-1 ring-[var(--border-subtle)]">
        {options.map(([option, name]) => (
          <button
            key={String(option)}
            type="button"
            data-note-option={`${id}-${option}`}
            aria-pressed={value === option}
            onClick={() => onChange(option)}
            className={`min-h-9 rounded-md px-3 font-medium ${
              value === option ? 'bg-[var(--accent-soft)] text-[var(--accent)] ring-1 ring-[var(--accent)]' : 'text-[var(--text-secondary)]'
            }`}
          >
            {name}
          </button>
        ))}
      </div>
    </div>
  );
}

const Switch: React.FC<{ label: string; hint: string; id: string; value: boolean; onChange: (value: boolean) => void }> = ({ label, hint, id, value, onChange }) => (
  <label className="flex min-h-10 cursor-pointer items-center justify-between gap-3">
    <span>
      <span className="block font-medium text-[var(--text-primary)]">{label}</span>
      <span className="block text-[11px] text-[var(--text-muted)]">{hint}</span>
    </span>
    <input type="checkbox" role="switch" data-note-option={id} checked={value} onChange={(e) => onChange(e.target.checked)} />
  </label>
);

export const NoteOptions: React.FC<{ notes: NoteSettings; onChange: (notes: NoteSettings) => void }> = ({ notes, onChange }) => (
  <div id="note-options" className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3.5 text-xs">
    <p className="font-semibold text-[var(--text-primary)]">Notes on the page</p>
    <Choice id="tap" label="Tapping a badge" hint="Open the note large, or show a small preview first" value={notes.badgeTap}
      options={[['open', 'Open large'], ['preview', 'Preview']]} onChange={(badgeTap) => onChange({ ...notes, badgeTap })} />
    <Choice id="kinds" label="Badges" hint="Types are Important, Mnemonic, Ask a senior and Revise, each with its colour" value={notes.badgeKinds}
      options={[[false, 'One amber badge'], [true, 'Let me choose a type']]} onChange={(badgeKinds) => onChange({ ...notes, badgeKinds })} />
    <Switch id="show" label="Show badges on the page" hint="Hidden notes stay in the Threads list" value={notes.showBadges}
      onChange={(showBadges) => onChange({ ...notes, showBadges })} />
    <div data-note-badge-size className="flex flex-wrap items-center justify-between gap-2">
      <div className="min-w-0 flex-1 basis-52">
        <p className="font-medium text-[var(--text-primary)]">Badge size</p>
        <p className="text-[11px] text-[var(--text-muted)]">How large a note's badge is on the page. A small one is as easy to tap</p>
      </div>
      <SizeSlider key={notes.badgeScale} label="Badge size" hideLabel value={notes.badgeScale * 100} range={[40, 150]}
        preview={(v) => (
          <span className="flex items-center gap-2">
            <span className="grid place-items-center rounded-full text-white" style={{ backgroundColor: AMBER, width: v * 0.24, height: v * 0.24 }}>
              <NoteMarkIcon className="size-[58%]" />
            </span>
            {Math.round(v)}%
          </span>
        )}
        onPick={(v) => onChange({ ...notes, badgeScale: Math.round(v) / 100 })} />
    </div>
    <Switch id="topic" label="Page and topic notes button" hint="Appears in the corner while you read a page or topic that has notes" value={notes.topicButton}
      onChange={(topicButton) => onChange({ ...notes, topicButton })} />
    <Choice id="picture-ink" label="Drawing on pictures in a note" hint="Inside: your marks belong to the picture and move and grow with it. Across: one drawing over the whole note, which stays where it is"
      value={notes.pictureInk} options={[['inside', 'Inside the picture'], ['across', 'Across the note']]} onChange={(pictureInk) => onChange({ ...notes, pictureInk })} />
    <Choice id="picture-overlap" label="When one picture meets another in a note" hint="Make room: they push each other out of the way. Overlap: one can lie on top of the other" value={notes.pictureOverlap}
      options={[[false, 'Make room'], [true, 'Overlap']]} onChange={(pictureOverlap) => onChange({ ...notes, pictureOverlap })} />
    <Choice id="board-paper" label="New whiteboards and notes start with" hint="The dots, lines or squares you used last, or a blank background. A whiteboard keeps the colour you used last" value={notes.boardPaper}
      options={[['last', 'Used last'], ['blank', 'Blank']]} onChange={(boardPaper) => onChange({ ...notes, boardPaper })} />
    <Switch id="board-preview" label="Show the background in previews" hint="Off gives a clean drawing. Each whiteboard has its own switch too" value={notes.boardPaperInPreview}
      onChange={(boardPaperInPreview) => onChange({ ...notes, boardPaperInPreview })} />
  </div>
);
