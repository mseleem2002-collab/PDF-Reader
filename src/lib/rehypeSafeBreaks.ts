/**
 * Safe custom remark + rehype plugins that convert literal `<br>`, `<br/>`, and `<br />`
 * tags inside Markdown prose and table cells into actual `<br />` elements—WITHOUT
 * enabling arbitrary raw HTML execution (`rehype-raw` is never used).
 *
 * - `remarkSafeLineBreaks`: converts standalone MDAST `html` nodes matching `<br>`, `<br/>`,
 *   or `<br />` into standard MDAST `break` nodes (which `remark-rehype` turns into `<br />`).
 * - `rehypeSafeLineBreaks`: converts any `<br>`, `<br/>`, or `<br />` found inside HAST `text`
 *   or `raw` nodes (skipping `<pre>`, `<code>`, `<script>`, and `<style>`) into `<br />` elements.
 */

interface AstNode {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: AstNode[];
}

const SKIP_TAGS = new Set(['pre', 'code', 'script', 'style']);
const SINGLE_BR_REGEX = /^\s*<br\s*\/?>\s*$/i;
const BR_TAG_REGEX = /<br\s*\/?>/gi;
const BR_TEST_REGEX = /<br\s*\/?>/i;

function transformMdastChildren(node: AstNode): void {
  if (!node.children || node.children.length === 0) return;
  if (node.type === 'code' || node.type === 'inlineCode') return;

  const nextChildren: AstNode[] = [];
  let changed = false;

  for (const child of node.children) {
    if (child.type === 'html' && typeof child.value === 'string') {
      if (SINGLE_BR_REGEX.test(child.value)) {
        nextChildren.push({ type: 'break' });
        changed = true;
        continue;
      }
      if (BR_TEST_REGEX.test(child.value)) {
        BR_TAG_REGEX.lastIndex = 0;
        const parts = child.value.split(BR_TAG_REGEX);
        for (let i = 0; i < parts.length; i++) {
          if (parts[i].length > 0) {
            nextChildren.push({ type: 'text', value: parts[i] });
          }
          if (i < parts.length - 1) {
            nextChildren.push({ type: 'break' });
          }
        }
        changed = true;
        continue;
      }
    }

    transformMdastChildren(child);
    nextChildren.push(child);
  }

  if (changed) {
    node.children = nextChildren;
  }
}

export function remarkSafeLineBreaks() {
  return (tree: AstNode) => {
    transformMdastChildren(tree);
  };
}

function transformHastChildren(node: AstNode): void {
  if (!node.children || node.children.length === 0) return;
  if (node.type === 'element' && node.tagName && SKIP_TAGS.has(node.tagName.toLowerCase())) {
    return;
  }

  const nextChildren: AstNode[] = [];
  let changed = false;

  for (const child of node.children) {
    if (
      (child.type === 'text' || child.type === 'raw') &&
      typeof child.value === 'string' &&
      BR_TEST_REGEX.test(child.value)
    ) {
      BR_TAG_REGEX.lastIndex = 0;
      const parts = child.value.split(BR_TAG_REGEX);
      for (let i = 0; i < parts.length; i++) {
        if (parts[i].length > 0) {
          nextChildren.push({ type: 'text', value: parts[i] });
        }
        if (i < parts.length - 1) {
          nextChildren.push({
            type: 'element',
            tagName: 'br',
            properties: {},
            children: [],
          });
        }
      }
      changed = true;
    } else {
      transformHastChildren(child);
      nextChildren.push(child);
    }
  }

  if (changed) {
    node.children = nextChildren;
  }
}

export function rehypeSafeLineBreaks() {
  return (tree: AstNode) => {
    transformHastChildren(tree);
  };
}
