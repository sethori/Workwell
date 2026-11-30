/**
 * Markdown to a printable HTML page, for "Export as PDF". Raw HTML in the
 * document is dropped (documents can hold content agents saved from the web),
 * and the page is meant to be loaded with JavaScript off.
 */
import { Marked } from 'marked';
import { splitFrontmatter } from './frontmatter.js';

const md = new Marked({ gfm: true, breaks: false });
md.use({ renderer: { html: () => '' } });

const escape = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

const CSS = `
body { font: 11pt/1.5 system-ui, 'Segoe UI', sans-serif; color: #1a1e27; margin: 0; }
h1 { font-size: 20pt; margin: 0 0 12pt; } h2 { font-size: 15pt; margin: 18pt 0 8pt; } h3 { font-size: 12.5pt; margin: 14pt 0 6pt; }
table { border-collapse: collapse; width: 100%; margin: 8pt 0; } th, td { border: 1px solid #c9ced8; padding: 4pt 6pt; text-align: left; vertical-align: top; }
th { background: #eef0f4; } code, pre { font-family: ui-monospace, Consolas, monospace; font-size: 9.5pt; } pre { background: #f4f6f9; padding: 8pt; white-space: pre-wrap; }
blockquote { border-left: 3px solid #c9ced8; margin: 8pt 0; padding: 0 10pt; color: #566070; } img { max-width: 100%; }
li input[type=checkbox] { margin-right: 6pt; } ul:has(> li > input[type=checkbox]) { list-style: none; padding-left: 4pt; }
.meta { color: #677183; font-size: 9pt; margin-bottom: 14pt; }
`;

/** A whole HTML page for a Markdown document. baseHref resolves its relative links and images. */
export function markdownToHtmlPage(markdown: string, opts: { title: string; baseHref?: string; footer?: string }): string {
  const { body } = splitFrontmatter(markdown);
  const html = md.parse(body, { async: false }) as string;
  return `<!doctype html><html><head><meta charset="utf-8"><title>${escape(opts.title)}</title>${
    opts.baseHref ? `<base href="${escape(opts.baseHref)}">` : ''
  }<style>${CSS}</style></head><body>${html}${opts.footer ? `<p class="meta">${escape(opts.footer)}</p>` : ''}</body></html>`;
}
