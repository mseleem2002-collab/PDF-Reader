/**
 * Pre-render medical Markdown & LaTeX-to-Unicode sanitizer.
 *
 * Cleans up raw `$` wrappers around gene/protein symbols (`$APC$`, `$KRAS$`, `$TP53$`),
 * inline Greek letters (`GSK-3$\beta$`, `$\beta$-catenin`), arrows (`$\rightarrow$`),
 * and common physiological ions (`$Na^+$`, `$Ca^{2+}$`, `$HCO_3^-$`) in BOTH existing
 * saved replies and new replies—while skipping fenced code blocks (such as Mermaid diagrams),
 * inline code spans, currency values (`$50`), and genuine multi-term equations (`$$...$$`).
 */

const LATEX_SYMBOL_MAP: Record<string, string> = {
  alpha: 'α',
  beta: 'β',
  gamma: 'γ',
  delta: 'δ',
  epsilon: 'ε',
  varepsilon: 'ε',
  zeta: 'ζ',
  eta: 'η',
  theta: 'θ',
  kappa: 'κ',
  lambda: 'λ',
  mu: 'μ',
  nu: 'ν',
  pi: 'π',
  rho: 'ρ',
  sigma: 'σ',
  tau: 'τ',
  phi: 'φ',
  varphi: 'φ',
  chi: 'χ',
  psi: 'ψ',
  omega: 'ω',
  Alpha: 'Α',
  Beta: 'Β',
  Gamma: 'Γ',
  Delta: 'Δ',
  Theta: 'Θ',
  Lambda: 'Λ',
  Sigma: 'Σ',
  Omega: 'Ω',
  rightarrow: '→',
  to: '→',
  longrightarrow: '→',
  Rightarrow: '⇒',
  leftarrow: '←',
  longleftarrow: '←',
  Leftarrow: '⇐',
  leftrightarrow: '↔',
  Leftrightarrow: '⇔',
  uparrow: '↑',
  downarrow: '↓',
  updownarrow: '↕',
  ge: '≥',
  geq: '≥',
  le: '≤',
  leq: '≤',
  pm: '±',
  mp: '∓',
  times: '×',
  cdot: '·',
  approx: '≈',
  neq: '≠',
  ne: '≠',
  infty: '∞',
  degree: '°',
  circ: '°',
};

const KNOWN_IONS: Record<string, string> = {
  'Na^+': 'Na⁺',
  'Na^{+}': 'Na⁺',
  'K^+': 'K⁺',
  'K^{+}': 'K⁺',
  'H^+': 'H⁺',
  'H^{+}': 'H⁺',
  'Li^+': 'Li⁺',
  'Li^{+}': 'Li⁺',
  'Cl^-': 'Cl⁻',
  'Cl^{-}': 'Cl⁻',
  'OH^-': 'OH⁻',
  'OH^{-}': 'OH⁻',
  'Ca^{2+}': 'Ca²⁺',
  'Ca^2+': 'Ca²⁺',
  'Mg^{2+}': 'Mg²⁺',
  'Mg^2+': 'Mg²⁺',
  'Fe^{2+}': 'Fe²⁺',
  'Fe^2+': 'Fe²⁺',
  'Fe^{3+}': 'Fe³⁺',
  'Fe^3+': 'Fe³⁺',
  'Cu^{2+}': 'Cu²⁺',
  'Zn^{2+}': 'Zn²⁺',
  'HCO_3^-': 'HCO₃⁻',
  'HCO_3^{-}': 'HCO₃⁻',
  'HCO_{3}^-': 'HCO₃⁻',
  'HCO_{3}^{-}': 'HCO₃⁻',
  'NH_4^+': 'NH₄⁺',
  'NH_4^{+}': 'NH₄⁺',
  'PO_4^{3-}': 'PO₄³⁻',
  'HPO_4^{2-}': 'HPO₄²⁻',
  'H_2PO_4^-': 'H₂PO₄⁻',
  'SO_4^{2-}': 'SO₄²⁻',
  'H_2O': 'H₂O',
  'CO_2': 'CO₂',
  'O_2': 'O₂',
  'N_2': 'N₂',
  'H_2CO_3': 'H₂CO₃',
  'HbA_{1c}': 'HbA₁c',
  'HbA_1c': 'HbA₁c',
};

const SUPERSCRIPT_DIGITS: Record<string, string> = {
  '0': '⁰',
  '1': '¹',
  '2': '²',
  '3': '³',
  '4': '⁴',
  '5': '⁵',
  '6': '⁶',
  '7': '⁷',
  '8': '⁸',
  '9': '⁹',
  '+': '⁺',
  '-': '⁻',
};

const SUBSCRIPT_DIGITS: Record<string, string> = {
  '0': '₀',
  '1': '₁',
  '2': '₂',
  '3': '₃',
  '4': '₄',
  '5': '₅',
  '6': '₆',
  '7': '₇',
  '8': '₈',
  '9': '₉',
  '+': '₊',
  '-': '₋',
};

function toSuperscript(str: string): string {
  return [...str].map((ch) => SUPERSCRIPT_DIGITS[ch] ?? ch).join('');
}

function toSubscript(str: string): string {
  return [...str].map((ch) => SUBSCRIPT_DIGITS[ch] ?? ch).join('');
}

function replaceInsideProse(prose: string): string {
  // Escape price markers before remark-math pairs "$50 to $100" as TeX.
  // Keep numeric formulas such as $2 + 3$ and $5\times 10^2$ intact.
  prose = prose.replace(
    /(?<![\\$])\$(?=\d[\d,]*(?:\.\d+)?(?:[ \t]+[A-Za-z$]|[-–—]\s*\$|[.,!?;:](?!\d)|[)\]]|[ \t]*$))/gm,
    '\\$'
  );
  // Process single-dollar inline math `$...$` while leaving display math `$$...$$` untouched.
  // Allow attached word/hyphen boundaries like `GSK-3$\beta$` or `$\beta$-catenin`.
  return prose.replace(/(?<![\\$])\$(?!\$)([^\n$]+?)(?<!\\)\$(?!\$)/g, (fullMatch, rawInner: string) => {
    const inner = rawInner.trim();
    if (!inner) return fullMatch;

    // Protect currency ranges like "$50 to $100" where inner starts with a digit and has spaces
    if (/^\d/.test(inner) && !/^(\d+\s*\\(times|pm|cdot|ge|geq|le|leq|approx|degree|circ))/.test(inner)) {
      return fullMatch;
    }

    // 1. Exact single LaTeX command like `$\beta$`, `$\rightarrow$`, `$\ge$`
    const singleCmd = /^\\([A-Za-z]+)$/.exec(inner);
    if (singleCmd && LATEX_SYMBOL_MAP[singleCmd[1]]) {
      return LATEX_SYMBOL_MAP[singleCmd[1]];
    }

    // 2. Unwrap `\text{...}` or `\mathrm{...}` around known ions or symbols
    const normalizedIon = inner
      .replace(/\\(?:text|mathrm|rm|mathbf|mathit)\{([^{}]+)\}/g, '$1')
      .replace(/\s+/g, '');
    if (KNOWN_IONS[normalizedIon]) {
      return KNOWN_IONS[normalizedIon];
    }

    // 3. Generic simple chemical/ion notation like `$K^+$`, `$Ca^{2+}$`, `$HCO_3^-$`, `$O_2$`
    const ionMatch =
      /^([A-Z][A-Za-z]{0,5})(?:_\{?([0-9]+)\}?)?(?:\^\{?([0-9]*[+-])\}?)?$/.exec(normalizedIon);
    if (ionMatch && (ionMatch[2] || ionMatch[3])) {
      const base = ionMatch[1];
      const sub = ionMatch[2] ? toSubscript(ionMatch[2]) : '';
      const sup = ionMatch[3] ? toSuperscript(ionMatch[3]) : '';
      return `${base}${sub}${sup}`;
    }

    // 4. Compound inline Greek/symbol+word wrappers like `$\beta$-catenin` (already caught above)
    //    or `$\beta\text{-catenin}$` or `$\text{GSK-3}\beta$` or `$IL-6 \rightarrow CRP$`
    if (inner.includes('\\') && !/\\(frac|sqrt|sum|int|prod|lim|left|right|begin|end|over|binom)/.test(inner)) {
      let replaced = inner
        .replace(/\\(?:text|mathrm|rm|mathbf|mathit|operatorname)\{([^{}]+)\}/g, '$1')
        .replace(/\\([A-Za-z]+)/g, (m, cmd: string) => LATEX_SYMBOL_MAP[cmd] ?? m)
        .replace(/\\,/g, ' ')
        .replace(/\\;/g, ' ');
      // If all backslash commands were cleanly converted to Unicode, return clean text
      if (!replaced.includes('\\') && !/[{}^_]/.test(replaced)) {
        return replaced.replace(/\s+/g, ' ').trim();
      }
      // Also convert simple trailing sub/superscripts after removing commands
      replaced = replaced
        .replace(/_\{?([0-9]+)\}?/g, (_m, d: string) => toSubscript(d))
        .replace(/\^(?:\{([0-9]*[+-]?)\}|([0-9]*[+-])(?![0-9A-Za-z])|([0-9]))/g,
          (_m, a?: string, b?: string, c?: string) => toSuperscript(a ?? b ?? c ?? ''));
      // Anything still raised or lowered is left to KaTeX, so an exponent is never flattened.
      if (!/[\\{}^_]/.test(replaced)) {
        return replaced.replace(/\s+/g, ' ').trim();
      }
    }

    // 5. Bare single-word gene/protein/receptor LaTeX wrappers like `$APC$`, `$KRAS$`, `$TP53$`, `$BRCA1$`
    //    (Never matches currency like `$50` because first char must be A-Z/a-z)
    if (/^[A-Za-z][A-Za-z0-9-]{0,12}$/.test(inner)) {
      return `*${inner}*`;
    }

    // Preserve genuine inline mathematical expressions for KaTeX to render
    return fullMatch;
  });
}

/**
 * Sanitizes medical Markdown text before passing to ReactMarkdown + remark-math + rehype-katex.
 * Preserves fenced code blocks (including ```mermaid) and inline `code` spans verbatim.
 */
export function sanitizeMedicalMarkdown(raw: string): string {
  if (!raw || !raw.includes('$')) return raw;

  // Split by fenced code blocks (```...```) and embedded data:image/ Markdown images so neither is altered
  const blockRegex = /(```[\s\S]*?```|!\[[^\]]*\]\(data:image\/[^)]+\))/g;
  const segments = raw.split(blockRegex);

  return segments
    .map((segment, idx) => {
      // Odd indices are fenced code blocks or embedded data:image/ tokens
      if (idx % 2 === 1) return segment;

      // Within non-fenced text, skip inline `code` spans
      const inlineCodeRegex = /((?<![\\`])``[^\n]+?``(?!`)|(?<![\\`])`[^`\n]+`(?!`))/g;
      const inlineParts = segment.split(inlineCodeRegex);
      return inlineParts
        .map((part, pIdx) => (pIdx % 2 === 1 ? part : replaceInsideProse(part)))
        .join('');
    })
    .join('');
}
