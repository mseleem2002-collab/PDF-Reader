import React from 'react';
import {
  Bookmark, BookOpenText, Cog, Columns2, Feather, FlaskConical, Footprints, GraduationCap, HeartPulse, Image, Key, LayoutDashboard, Lightbulb, Link2,
  ListChecks, ListOrdered, MessageCircleQuestionMark, Pill, Puzzle, Scale, Sparkles, SpellCheck, Split, Target, TextSearch,
  TriangleAlert, UnfoldVertical, Workflow, type LucideIcon,
} from 'lucide-react';
import type { BuiltInPresetId } from '../lib/presets';

/** One icon for each preset, never the same one twice */
const ICONS: Record<BuiltInPresetId, LucideIcon> = {
  auto_decide: Sparkles,
  what_is_this: BookOpenText,
  simple_meaning: SpellCheck,
  clarify: TextSearch,
  elaborate: UnfoldVertical,
  simplify: Feather,
  analogy: Puzzle,
  link_to_context: Link2,
  compare: Columns2,
  compare_prose: Scale,
  why: MessageCircleQuestionMark,
  mechanism: Cog,
  how: Footprints,
  why_it_matters: Target,
  presentation: HeartPulse,
  differentials: Split,
  investigations: FlaskConical,
  management: Pill,
  red_flags: TriangleAlert,
  key_takeaways: Key,
  exam_pearls: GraduationCap,
  memory_hook: Lightbulb,
  test_me: ListChecks,
  organize_text: ListOrdered,
  diagram: Workflow,
  summary_figure: LayoutDashboard,
  illustration: Image,
};

export const PresetIcon: React.FC<{ id: string; className?: string }> = ({ id, className = 'h-3.5 w-3.5 shrink-0' }) => {
  const Icon = (ICONS as Partial<Record<string, LucideIcon>>)[id] ?? Bookmark;
  return <Icon className={className} aria-hidden />;
};
