// Convert between TipTap JSON documents and plain Markdown files.
// Sketch blocks are written as a normal image line: ![Sketch 1](sketches/<id>.svg)
// so other Markdown apps show the drawing, and Notezz can turn it back into a sketch.
import { marked } from 'marked';

const SKETCH_SRC = /^sketches\/([A-Za-z0-9_-]+)\.svg$/;

/* ---------------- TipTap JSON -> Markdown ---------------- */

function escapeText(text) {
  return text.replace(/([\\`*_[\]<>~])/g, '\\$1');
}

function inlineToMd(nodes = []) {
  let out = '';
  for (const node of nodes) {
    if (node.type === 'hardBreak') {
      out += '\\\n';
      continue;
    }
    if (node.type !== 'text') continue;
    const marks = node.marks || [];
    const has = (t) => marks.find((m) => m.type === t);
    let t = has('code') ? '`' + node.text.replace(/`/g, '​`') + '`' : escapeText(node.text);
    if (has('bold')) t = `**${t}**`;
    if (has('italic')) t = `*${t}*`;
    if (has('strike')) t = `~~${t}~~`;
    const link = has('link');
    if (link) t = `[${t}](${link.attrs?.href || ''})`;
    out += t;
  }
  return out;
}

const indent = (text, pad) =>
  text
    .split('\n')
    .map((line) => (line ? pad + line : line))
    .join('\n');

function listToMd(node, ordered, ctx) {
  let n = node.attrs?.start ?? 1;
  return (node.content || [])
    .map((item) => {
      const marker = ordered ? `${n++}. ` : '- ';
      const inner = blocksToMd(item.content || [], ctx, '\n');
      const [first, ...rest] = inner.split('\n');
      const pad = ' '.repeat(marker.length);
      return marker + first + (rest.length ? '\n' + indent(rest.join('\n'), pad) : '');
    })
    .join('\n');
}

function blockToMd(node, ctx) {
  switch (node.type) {
    case 'paragraph': {
      const text = inlineToMd(node.content);
      // Keep paragraphs that start like Markdown syntax from turning into it.
      return text.replace(/^(#{1,6}\s|[-+]\s|\d+[.)]\s|>)/, '\\$1');
    }
    case 'heading':
      return '#'.repeat(node.attrs?.level || 1) + ' ' + inlineToMd(node.content);
    case 'bulletList':
      return listToMd(node, false, ctx);
    case 'orderedList':
      return listToMd(node, true, ctx);
    case 'blockquote':
      return blocksToMd(node.content || [], ctx)
        .split('\n')
        .map((l) => (l ? '> ' + l : '>'))
        .join('\n');
    case 'codeBlock': {
      const text = (node.content || []).map((t) => t.text).join('');
      return '```' + (node.attrs?.language || '') + '\n' + text + '\n```';
    }
    case 'horizontalRule':
      return '---';
    case 'sketch': {
      const id = node.attrs?.id;
      const name = ctx.sketches?.[id]?.name || 'Sketch';
      return `![${name.replace(/[[\]]/g, '')}](sketches/${id}.svg)`;
    }
    default:
      return inlineToMd(node.content);
  }
}

function blocksToMd(nodes, ctx, sep = '\n\n') {
  return nodes.map((n) => blockToMd(n, ctx)).join(sep);
}

export function toMarkdown(doc, sketches) {
  const md = blocksToMd(doc?.content || [], { sketches });
  return md.replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

/* ---------------- Markdown -> TipTap JSON ---------------- */

function inlineFromTokens(tokens = [], marks = []) {
  const out = [];
  const text = (t) => {
    if (t) out.push(marks.length ? { type: 'text', text: t, marks } : { type: 'text', text: t });
  };
  for (const tok of tokens) {
    switch (tok.type) {
      case 'text':
        if (tok.tokens?.length) out.push(...inlineFromTokens(tok.tokens, marks));
        else text(decode(tok.text));
        break;
      case 'escape':
        text(tok.text);
        break;
      case 'strong':
        out.push(...inlineFromTokens(tok.tokens, [...marks, { type: 'bold' }]));
        break;
      case 'em':
        out.push(...inlineFromTokens(tok.tokens, [...marks, { type: 'italic' }]));
        break;
      case 'del':
        out.push(...inlineFromTokens(tok.tokens, [...marks, { type: 'strike' }]));
        break;
      case 'codespan':
        out.push({ type: 'text', text: decode(tok.text).replace(/​`/g, '`'), marks: [...marks, { type: 'code' }] });
        break;
      case 'link':
        out.push(...inlineFromTokens(tok.tokens, [...marks, { type: 'link', attrs: { href: tok.href } }]));
        break;
      case 'br':
        out.push({ type: 'hardBreak' });
        break;
      case 'image':
        text(tok.text || tok.href);
        break;
      default:
        text(decode(tok.raw || tok.text || ''));
    }
  }
  return out.filter((n) => n.type !== 'text' || n.text);
}

function decode(s) {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
}

const para = (content) => (content.length ? { type: 'paragraph', content } : { type: 'paragraph' });

function blocksFromTokens(tokens = []) {
  const out = [];
  for (const tok of tokens) {
    switch (tok.type) {
      case 'space':
        break;
      case 'paragraph': {
        const only = tok.tokens?.length === 1 && tok.tokens[0];
        const m = only && only.type === 'image' && SKETCH_SRC.exec(only.href);
        if (m) out.push({ type: 'sketch', attrs: { id: m[1] } });
        else out.push(para(inlineFromTokens(tok.tokens)));
        break;
      }
      case 'text':
        out.push(para(inlineFromTokens(tok.tokens || [{ type: 'text', text: tok.text }])));
        break;
      case 'heading':
        out.push({ type: 'heading', attrs: { level: Math.min(tok.depth, 6) }, content: inlineFromTokens(tok.tokens) });
        break;
      case 'list': {
        const items = tok.items.map((item) => {
          const content = blocksFromTokens(item.tokens);
          return { type: 'listItem', content: content.length ? content : [{ type: 'paragraph' }] };
        });
        out.push(
          tok.ordered
            ? { type: 'orderedList', attrs: { start: Number(tok.start) || 1 }, content: items }
            : { type: 'bulletList', content: items },
        );
        break;
      }
      case 'blockquote': {
        const content = blocksFromTokens(tok.tokens);
        out.push({ type: 'blockquote', content: content.length ? content : [{ type: 'paragraph' }] });
        break;
      }
      case 'code':
        out.push({
          type: 'codeBlock',
          attrs: { language: tok.lang || null },
          content: tok.text ? [{ type: 'text', text: tok.text }] : undefined,
        });
        break;
      case 'hr':
        out.push({ type: 'horizontalRule' });
        break;
      default:
        // tables, raw HTML, etc. are kept as plain text so nothing is lost
        if (tok.raw?.trim()) out.push(para([{ type: 'text', text: tok.raw.trim() }]));
    }
  }
  return out;
}

export function fromMarkdown(md) {
  const content = blocksFromTokens(marked.lexer(md || ''));
  return { type: 'doc', content: content.length ? content : [{ type: 'paragraph' }] };
}
