export function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function splitFrontmatter(content) {
  const normalized = (content || '').replace(/\r\n/g, '\n');
  const match = normalized.match(/^---\n([\s\S]*?)\n---\n?/);
  if (!match) {
    return { frontmatter: null, body: normalized, bodyStartLine: 0 };
  }

  const rawYaml = match[1];
  const props = {};
  const lines = rawYaml.split('\n');
  let currentKey = null;

  for (const line of lines) {
    const listItem = line.match(/^\s*-\s+(.*)$/);
    if (listItem && currentKey) {
      if (!Array.isArray(props[currentKey])) props[currentKey] = [];
      props[currentKey].push(listItem[1].trim().replace(/^["']|["']$/g, ''));
      continue;
    }
    const kv = line.match(/^([a-zA-Z0-9_-]+):\s*(.*)$/);
    if (kv) {
      currentKey = kv[1];
      const val = kv[2].trim();
      if (val.startsWith('[') && val.endsWith(']')) {
        props[currentKey] = val
          .slice(1, -1)
          .split(',')
          .map((s) => s.trim().replace(/^["']|["']$/g, ''))
          .filter(Boolean);
      } else if (val) {
        props[currentKey] = val.replace(/^["']|["']$/g, '');
      } else {
        props[currentKey] = [];
      }
    }
  }

  const consumedLines = match[0].split('\n').length - 1;
  return {
    frontmatter: props,
    body: normalized.slice(match[0].length),
    bodyStartLine: consumedLines
  };
}

export function extractWikilinks(content) {
  const { body } = splitFrontmatter(content);
  const cleaned = body.replace(/```[\s\S]*?```/g, '');
  const regex = /\[\[([^\[\]]+)\]\]/g;
  const links = [];
  let match;
  while ((match = regex.exec(cleaned)) !== null) {
    const raw = match[1].trim();
    const target = raw.split(/\\?\||#/)[0].trim();
    if (target && !links.includes(target)) links.push(target);
  }
  return links;
}

export function extractTags(content) {
  const { frontmatter, body } = splitFrontmatter(content);
  const tags = [];

  if (frontmatter && Array.isArray(frontmatter.tags)) {
    for (const t of frontmatter.tags) {
      const normalized = (t.startsWith('#') ? t : `#${t}`).toLowerCase();
      if (!tags.includes(normalized)) tags.push(normalized);
    }
  }

  const cleaned = body.replace(/```[\s\S]*?```/g, '').replace(/`[^`]+`/g, '');
  const regex = /(^|\s)(#[а-яА-ЯёЁa-zA-Z0-9_/-]+)/g;
  let match;
  while ((match = regex.exec(cleaned)) !== null) {
    const tag = match[2].toLowerCase();
    if (/[а-яА-ЯёЁa-zA-Z]/.test(tag) && !tags.includes(tag)) {
      tags.push(tag);
    }
  }
  return tags;
}

export function extractHeadings(content) {
  const { body, bodyStartLine } = splitFrontmatter(content);
  const lines = body.split('\n');
  const headings = [];
  let inCode = false;

  lines.forEach((line, idx) => {
    if (line.trim().startsWith('```')) {
      inCode = !inCode;
      return;
    }
    if (inCode) return;
    const m = line.match(/^(#{1,3})\s+(.+)$/);
    if (m) {
      headings.push({
        level: m[1].length,
        text: m[2].replace(/[*_`]/g, '').trim(),
        id: `heading-${bodyStartLine + idx}`
      });
    }
  });
  return headings;
}

function renderInline(text, noteTitleSet) {
  let html = escapeHtml(text);

  const codeTokens = [];
  html = html.replace(/`([^`]+)`/g, (_, code) => {
    const idx = codeTokens.length;
    codeTokens.push(`<code class="inline-code">${code}</code>`);
    return `\u0000CODE${idx}\u0000`;
  });

  html = html.replace(
    /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
    '<a class="ext-link" href="$2" target="_blank" rel="noopener noreferrer">$1</a>'
  );

  html = html.replace(/\[\[([^\[\]]+)\]\]/g, (_, rawInner) => {
    const parts = rawInner.split(/\\?\|/);
    const targetAndHash = parts[0].trim();
    const display = (parts[1] || targetAndHash).trim();
    const [targetTitle] = targetAndHash.split('#');
    const cleanTarget = targetTitle.trim();
    const exists = noteTitleSet.has(cleanTarget.toLowerCase());
    const cls = exists ? 'wikilink' : 'wikilink unresolved';
    return `<a href="#" class="${cls}" data-wikilink="${escapeHtml(cleanTarget)}">${escapeHtml(display)}</a>`;
  });

  html = html.replace(/==([^=]+)==/g, '<mark>$1</mark>');
  html = html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  html = html.replace(/\*([^*]+)\*/g, '<em>$1</em>');
  html = html.replace(/~~([^~]+)~~/g, '<del>$1</del>');

  html = html.replace(/(^|\s)(#[а-яА-ЯёЁa-zA-Z0-9_/-]+)/g, (full, space, tag) => {
    if (!/[а-яА-ЯёЁa-zA-Z]/.test(tag)) return full;
    return `${space}<span class="tag-pill" data-tag="${escapeHtml(tag.toLowerCase())}">${tag}</span>`;
  });

  html = html.replace(/\u0000CODE(\d+)\u0000/g, (_, idx) => codeTokens[Number(idx)]);
  return html;
}

function renderFrontmatterCard(fm) {
  if (!fm || Object.keys(fm).length === 0) return '';
  const items = Object.entries(fm)
    .filter(([, v]) => (Array.isArray(v) ? v.length > 0 : Boolean(v)))
    .map(([k, v]) => {
      if (k === 'tags' && Array.isArray(v)) {
        const pills = v
          .map((t) => {
            const tag = (t.startsWith('#') ? t : `#${t}`).toLowerCase();
            return `<span class="tag-pill" data-tag="${escapeHtml(tag)}">${escapeHtml(tag)}</span>`;
          })
          .join(' ');
        return `<div class="fm-item"><span class="fm-key">${escapeHtml(k)}</span>${pills}</div>`;
      }
      const text = Array.isArray(v) ? v.join(', ') : String(v);
      return `<div class="fm-item"><span class="fm-key">${escapeHtml(k)}</span><span class="fm-val">${escapeHtml(text)}</span></div>`;
    });

  if (items.length === 0) return '';
  return `<div class="fm-card">${items.join('')}</div>`;
}

function isTableSeparator(line) {
  return /^\s*\|?(\s*:?-+:?\s*\|)+\s*:?-+:?\s*\|?\s*$/.test(line);
}

function splitTableCells(line) {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  const cells = [];
  let cur = '';
  for (let i = 0; i < trimmed.length; i++) {
    if (trimmed[i] === '\\' && trimmed[i + 1] === '|') {
      cur += '\\|';
      i++;
    } else if (trimmed[i] === '|') {
      cells.push(cur.trim());
      cur = '';
    } else {
      cur += trimmed[i];
    }
  }
  cells.push(cur.trim());
  return cells;
}

function isListLine(line) {
  return /^\s*([-*]|\d+\.)\s+/.test(line);
}

/**
 * Splits a Markdown document into lossless line-indexed blocks for single-pane Live Preview.
 * Every block knows its exact [startLine, endLine] (0-indexed inclusive) in the full document.
 */
export function parseBlocks(content) {
  const normalized = (content || '').replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  const blocks = [];
  let i = 0;

  // Frontmatter at very start
  if (lines[0] === '---') {
    let closeIdx = -1;
    for (let k = 1; k < lines.length; k++) {
      if (lines[k] === '---') {
        closeIdx = k;
        break;
      }
    }
    if (closeIdx !== -1) {
      blocks.push({
        index: blocks.length,
        type: 'frontmatter',
        startLine: 0,
        endLine: closeIdx,
        raw: lines.slice(0, closeIdx + 1).join('\n')
      });
      i = closeIdx + 1;
    }
  }

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // Fenced code or Mermaid
    const fenceMatch = trimmed.match(/^(`{3,})(.*)$/);
    if (fenceMatch) {
      const start = i;
      const fence = '`'.repeat(fenceMatch[1].length);
      const lang = fenceMatch[2].trim().toLowerCase();
      i++;
      while (i < lines.length && !lines[i].trim().startsWith(fence)) {
        i++;
      }
      const end = i < lines.length ? i : lines.length - 1;
      if (i < lines.length) i++;
      blocks.push({
        index: blocks.length,
        type: lang === 'mermaid' ? 'mermaid' : 'code',
        startLine: start,
        endLine: end,
        raw: lines.slice(start, end + 1).join('\n')
      });
      continue;
    }

    // Horizontal rule
    if (/^---+$/.test(trimmed)) {
      blocks.push({
        index: blocks.length,
        type: 'hr',
        startLine: i,
        endLine: i,
        raw: line
      });
      i++;
      continue;
    }

    // Heading
    const headingMatch = line.match(/^(#{1,3})\s+(.+)$/);
    if (headingMatch) {
      blocks.push({
        index: blocks.length,
        type: `h${headingMatch[1].length}`,
        startLine: i,
        endLine: i,
        raw: line
      });
      i++;
      continue;
    }

    // Markdown Table
    if (line.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const start = i;
      i += 2;
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
        i++;
      }
      const end = i - 1;
      blocks.push({
        index: blocks.length,
        type: 'table',
        startLine: start,
        endLine: end,
        raw: lines.slice(start, end + 1).join('\n')
      });
      continue;
    }

    // Callout / Blockquote
    if (trimmed.startsWith('>')) {
      const start = i;
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        i++;
      }
      const end = i - 1;
      blocks.push({
        index: blocks.length,
        type: 'quote',
        startLine: start,
        endLine: end,
        raw: lines.slice(start, end + 1).join('\n')
      });
      continue;
    }

    // List / Checklist block
    if (isListLine(line)) {
      const start = i;
      i++;
      while (i < lines.length && lines[i].trim()) {
        if (isListLine(lines[i]) || /^\s{2,}\S/.test(lines[i])) {
          i++;
        } else {
          break;
        }
      }
      const end = i - 1;
      blocks.push({
        index: blocks.length,
        type: 'list',
        startLine: start,
        endLine: end,
        raw: lines.slice(start, end + 1).join('\n')
      });
      continue;
    }

    // Normal paragraph
    const start = i;
    i++;
    while (i < lines.length) {
      const cur = lines[i];
      const t = cur.trim();
      if (
        !t ||
        t.startsWith('```') ||
        /^---+$/.test(t) ||
        /^#{1,3}\s+/.test(cur) ||
        t.startsWith('>') ||
        isListLine(cur) ||
        (cur.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1]))
      ) {
        break;
      }
      i++;
    }
    const end = i - 1;
    blocks.push({
      index: blocks.length,
      type: 'paragraph',
      startLine: start,
      endLine: end,
      raw: lines.slice(start, end + 1).join('\n')
    });
  }

  return blocks;
}

/**
 * Replaces the lines of a single block in the full document losslessly.
 * Set removeIfEmpty=true only when committing/closing the block editor so clearing
 * text mid-keystroke never shifts or overwrites adjacent blocks.
 */
export function replaceBlockInContent(content, block, newRaw, { removeIfEmpty = false } = {}) {
  const normalized = (content || '').replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  const replacement = newRaw.replace(/\r\n/g, '\n').split('\n');
  const deleteCount = block.endLine - block.startLine + 1;

  if (removeIfEmpty && newRaw.trim() === '') {
    lines.splice(block.startLine, deleteCount);
    if (lines[block.startLine] === '' && lines[block.startLine - 1] === '') {
      lines.splice(block.startLine, 1);
    }
    return lines.join('\n');
  }

  lines.splice(block.startLine, deleteCount, ...replacement);
  return lines.join('\n');
}

export function renderBlockHtml(block, noteTitleSet) {
  if (block.type === 'frontmatter') {
    const { frontmatter } = splitFrontmatter(block.raw + '\n');
    return renderFrontmatterCard(frontmatter) || '<div class="fm-card"><span class="fm-key">Свойства (YAML)</span></div>';
  }

  const lines = block.raw.split('\n');

  if (block.type === 'hr') {
    return '<hr />';
  }

  if (block.type === 'h1' || block.type === 'h2' || block.type === 'h3') {
    const lvl = Number(block.type[1]);
    const text = lines[0].replace(/^#{1,3}\s+/, '');
    return `<h${lvl} id="heading-${block.startLine}">${renderInline(text, noteTitleSet)}</h${lvl}>`;
  }

  if (block.type === 'code' || block.type === 'mermaid') {
    const first = lines[0].trim();
    const lang = first.replace(/^`+/, '').trim().toLowerCase();
    const hasClose = lines.length > 1 && lines[lines.length - 1].trim().startsWith('```');
    const bodyLines = lines.slice(1, hasClose ? -1 : undefined);
    if (block.type === 'mermaid' || lang === 'mermaid') {
      return `<div class="mermaid-block"><div class="mermaid">${escapeHtml(bodyLines.join('\n'))}</div></div>`;
    }
    return `<pre><code class="lang-${escapeHtml(lang || 'text')}">${escapeHtml(bodyLines.join('\n'))}</code></pre>`;
  }

  if (block.type === 'table') {
    const headers = splitTableCells(lines[0]);
    const rows = lines.slice(2).map(splitTableCells);
    const headHtml = headers.map((h) => `<th>${renderInline(h, noteTitleSet)}</th>`).join('');
    const bodyHtml = rows
      .map(
        (row) =>
          `<tr>${headers.map((_, idx) => `<td>${renderInline(row[idx] || '', noteTitleSet)}</td>`).join('')}</tr>`
      )
      .join('');
    return `<div class="md-table-wrap"><table><thead><tr>${headHtml}</tr></thead><tbody>${bodyHtml}</tbody></table></div>`;
  }

  if (block.type === 'quote') {
    const quoteLines = lines.map((l) => l.trim().replace(/^>\s?/, ''));
    const calloutMatch = quoteLines[0].match(/^\[!([a-zA-Z0-9_-]+)\]([+-])?\s*(.*)$/);
    if (calloutMatch) {
      const type = calloutMatch[1].toLowerCase();
      const fold = calloutMatch[2] || '';
      const title = calloutMatch[3] || type.toUpperCase();
      const innerHtml = quoteLines
        .slice(1)
        .map((l) =>
          l.trim().startsWith('- ')
            ? `<p>• ${renderInline(l.trim().slice(2), noteTitleSet)}</p>`
            : `<p>${renderInline(l, noteTitleSet)}</p>`
        )
        .join('');
      if (fold) {
        const openAttr = fold === '+' ? ' open' : '';
        return `<details class="callout callout-${escapeHtml(type)}"${openAttr}><summary class="callout-title">${renderInline(title, noteTitleSet)}</summary><div class="callout-body">${innerHtml}</div></details>`;
      }
      return `<div class="callout callout-${escapeHtml(type)}"><div class="callout-title">${renderInline(title, noteTitleSet)}</div><div class="callout-body">${innerHtml}</div></div>`;
    }
    return `<blockquote>${quoteLines.map((l) => `<p>${renderInline(l, noteTitleSet)}</p>`).join('')}</blockquote>`;
  }

  if (block.type === 'list') {
    let html = '';
    let inUl = false;
    let inOl = false;
    lines.forEach((line, relIdx) => {
      const absLine = block.startLine + relIdx;
      const taskMatch = line.match(/^(\s*)[-*]\s+\[([ xX])\]\s+(.*)$/);
      if (taskMatch) {
        if (inOl) {
          html += '</ol>';
          inOl = false;
        }
        if (!inUl) {
          html += '<ul>';
          inUl = true;
        }
        const checked = taskMatch[2].toLowerCase() === 'x';
        const indentPx = Math.min(48, Math.floor(taskMatch[1].length / 2) * 18);
        html += `<li class="task-item" style="padding-left:${indentPx}px">
          <input type="checkbox" class="md-checkbox" data-line="${absLine}" ${checked ? 'checked' : ''} />
          <span class="${checked ? 'task-done' : ''}">${renderInline(taskMatch[3], noteTitleSet)}</span>
        </li>`;
        return;
      }

      const ulMatch = line.match(/^(\s*)[-*]\s+(.*)$/);
      if (ulMatch) {
        if (inOl) {
          html += '</ol>';
          inOl = false;
        }
        if (!inUl) {
          html += '<ul>';
          inUl = true;
        }
        const indentPx = Math.min(48, Math.floor(ulMatch[1].length / 2) * 18);
        html += `<li style="margin-left:${indentPx}px">${renderInline(ulMatch[2], noteTitleSet)}</li>`;
        return;
      }

      const olMatch = line.match(/^(\s*)\d+\.\s+(.*)$/);
      if (olMatch) {
        if (inUl) {
          html += '</ul>';
          inUl = false;
        }
        if (!inOl) {
          html += '<ol>';
          inOl = true;
        }
        const indentPx = Math.min(48, Math.floor(olMatch[1].length / 2) * 18);
        html += `<li style="margin-left:${indentPx}px">${renderInline(olMatch[2], noteTitleSet)}</li>`;
        return;
      }

      if (line.trim()) {
        html += `<div class="list-cont">${renderInline(line.trim(), noteTitleSet)}</div>`;
      }
    });
    if (inUl) html += '</ul>';
    if (inOl) html += '</ol>';
    return html;
  }

  return `<p>${lines.map((l) => renderInline(l, noteTitleSet)).join('<br />')}</p>`;
}

export function renderMarkdown(content, notes = []) {
  const noteTitleSet = new Set(notes.map((n) => (n.title || '').toLowerCase()));
  const blocks = parseBlocks(content);
  if (blocks.length === 0) {
    return '<p class="empty-muted">Пустая заметка. Нажмите, чтобы начать писать...</p>';
  }
  return blocks.map((b) => renderBlockHtml(b, noteTitleSet)).join('\n');
}
