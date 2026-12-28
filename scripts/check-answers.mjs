// Measures the AI answers in a backup, for the regular check-up of the prompts.
//   node scripts/check-answers.mjs <backup.json> [since, such as 2026-12-28]
// It prints numbers only. Never commit a backup, or any text from one.
import { readFileSync } from 'node:fs';

const [file, sinceText] = process.argv.slice(2);
if (!file) throw new Error('Name the backup file');
const since = sinceText ? Date.parse(sinceText) : 0;
const data = JSON.parse(readFileSync(file, 'utf8'));

const answers = [];
for (const chat of [...data.threads, ...(data.sideQuestions ?? [])]) {
  for (const m of chat.messages) {
    if (m.role === 'user') continue;
    for (const v of m.versions?.length ? m.versions : [{ ...m, markdown: m.text, createdAt: m.timestamp }]) {
      if (v.createdAt < since) continue;
      const setup = v.origin?.setup ?? {};
      answers.push({
        text: v.markdown, rerun: v.origin?.via === 'rerun', mode: v.modeName ?? m.modeName ?? '?',
        brief: v.briefMode ?? Boolean(m.briefMode), presets: v.presets ?? m.presetsUsed ?? [],
        as: setup.presetsAs ?? '?', app: setup.app ?? 'not recorded', setup,
      });
    }
  }
}

const words = (t) => t.replace(/```[\s\S]*?```/g, '').split(/\s+/).filter(Boolean).length;
const median = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)] ?? 0;
const shapeOf = (t) => {
  const body = t.replace(/\*\*Exam point[\s\S]*$/, '');
  if (body.includes('```')) return 'figure';
  if (/^\|/m.test(body)) return 'table';
  if (/^#+ /m.test(body)) return 'headings';
  if (/^\d+\. /m.test(body)) return 'numbered';
  return /^\s*[-*] /m.test(body) ? 'bullets' : 'prose';
};
const share = (list, test) => `${Math.round((100 * list.filter(test).length) / list.length)}%`;

function table(title, keyOf) {
  const groups = new Map();
  for (const a of answers) groups.set(keyOf(a), [...(groups.get(keyOf(a)) ?? []), a]);
  console.log(`\n${title}`);
  console.table([...groups].sort((a, b) => b[1].length - a[1].length).map(([group, list]) => ({
    group, answers: list.length, words: median(list.map((a) => words(a.text))), longest: Math.max(...list.map((a) => words(a.text))),
    'first line': median(list.map((a) => words(a.text.trim().split('\n')[0]))),
    'exam point': share(list, (a) => a.text.includes('Exam point')),
    'about the passage': share(list, (a) => /\*\*[^*\n]*(note|mismatch|caveat|correction)[^*\n]*:?\*\*/i.test(a.text)),
    'run again': share(list, (a) => a.rerun),
    ...Object.fromEntries(['bullets', 'prose', 'table', 'numbered', 'headings', 'figure'].map((s) => [s, list.filter((a) => shapeOf(a.text) === s).length])),
  })));
}

console.log(`${answers.length} answers${sinceText ? ` since ${sinceText}` : ''}`);
table('By Mode', (a) => `${a.mode}${a.brief ? ', brief' : ''}`);
table('By question', (a) => (a.presets.length ? `${a.presets.join('+')} (${a.as})` : 'typed'));
table('By app version', (a) => a.app);
console.log('\nLong messages shortened for a new Gemini chat:', answers.filter((a) => a.setup.earlierCut).length);
