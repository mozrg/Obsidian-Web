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
    // Handle [[Note|Alias]], [[Note\|Alias]], [[Note#Heading]]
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

  // Protect inline code spans first
  const codeTokens = [];
  html = html.replace(/`([^`]+)`/g, (_, code) => {
    const idx = codeTokens.length;
    codeTokens.push(`<code class="inline-code">${code}</code>`);
    return `\u0000CODE${idx}\u0000`;
  });

  // External Markdown links [label](https://...)
  html = html.replace(
    /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
    '<a class="ext-link" href="$2" target="_blank" rel="noopener noreferrer">$1</a>'
  );

  // Wikilinks [[Note]], [[Note|Alias]], [[Note#Heading]]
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

  // Highlights ==text==
  html = html.replace(/==([^=]+)==/g, '<mark>$1</mark>');

  // Bold, Italic, Strike
  html = html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  html = html.replace(/\*([^*]+)\*/g, '<em>$1</em>');
  html = html.replace(/~~([^~]+)~~/g, '<del>$1</del>');

  // Inline #tags
  html = html.replace(/(^|\s)(#[а-яА-ЯёЁa-zA-Z0-9_/-]+)/g, (full, space, tag) => {
    if (!/[а-яА-ЯёЁa-zA-Z]/.test(tag)) return full;
    return `${space}<span class="tag-pill" data-tag="${escapeHtml(tag.toLowerCase())}">${tag}</span>`;
  });

  // Restore inline code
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

export function renderMarkdown(content, notes = []) {
  const noteTitleSet = new Set(notes.map((n) => (n.title || '').toLowerCase()));
  const { frontmatter, body, bodyStartLine } = splitFrontmatter(content);
  const lines = body.split('\n');

  let html = renderFrontmatterCard(frontmatter);
  let i = 0;
  let inUl = false;
  let inOl = false;

  const closeLists = () => {
    if (inUl) {
      html += '</ul>';
      inUl = false;
    }
    if (inOl) {
      html += '</ol>';
      inOl = false;
    }
  };

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();
    const absLineIndex = bodyStartLine + i;

    // Fenced code block (including Mermaid)
    const fenceMatch = trimmed.match(/^(`{3,})(.*)$/);
    if (fenceMatch) {
      closeLists();
      const fenceLen = fenceMatch[1].length;
      const lang = fenceMatch[2].trim().toLowerCase();
      const buf = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('`'.repeat(fenceLen))) {
        buf.push(lines[i]);
        i++;
      }
      i++; // skip closing fence
      if (lang === 'mermaid') {
        html += `<div class="mermaid-block"><div class="mermaid">${escapeHtml(buf.join('\n'))}</div></div>`;
      } else {
        html += `<pre><code class="lang-${escapeHtml(lang || 'text')}">${escapeHtml(buf.join('\n'))}</code></pre>`;
      }
      continue;
    }

    if (!trimmed) {
      closeLists();
      i++;
      continue;
    }

    // Horizontal rule
    if (/^---+$/.test(trimmed)) {
      closeLists();
      html += '<hr />';
      i++;
      continue;
    }

    // Heading
    const headingMatch = line.match(/^(#{1,3})\s+(.+)$/);
    if (headingMatch) {
      closeLists();
      const lvl = headingMatch[1].length;
      html += `<h${lvl} id="heading-${absLineIndex}">${renderInline(headingMatch[2], noteTitleSet)}</h${lvl}>`;
      i++;
      continue;
    }

    // Markdown Table
    if (line.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      closeLists();
      const headers = splitTableCells(line);
      i += 2; // skip header + separator
      const rows = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
        rows.push(splitTableCells(lines[i]));
        i++;
      }
      const headHtml = headers.map((h) => `<th>${renderInline(h, noteTitleSet)}</th>`).join('');
      const bodyHtml = rows
        .map(
          (row) =>
            `<tr>${headers.map((_, idx) => `<td>${renderInline(row[idx] || '', noteTitleSet)}</td>`).join('')}</tr>`
        )
        .join('');
      html += `<div class="md-table-wrap"><table><thead><tr>${headHtml}</tr></thead><tbody>${bodyHtml}</tbody></table></div>`;
      continue;
    }

    // Obsidian Callout (> [!type][-+] Optional Title) or Blockquote
    if (trimmed.startsWith('>')) {
      closeLists();
      const quoteLines = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i++;
      }
      const calloutMatch = quoteLines[0].match(/^\[!([a-zA-Z0-9_-]+)\]([+-])?\s*(.*)$/);
      if (calloutMatch) {
        const type = calloutMatch[1].toLowerCase();
        const fold = calloutMatch[2] || '';
        const title = calloutMatch[3] || type.toUpperCase();
        const innerLines = quoteLines.slice(1);
        const innerHtml = innerLines
          .map((l) => (l.trim().startsWith('- ') ? `<p>• ${renderInline(l.trim().slice(2), noteTitleSet)}</p>` : `<p>${renderInline(l, noteTitleSet)}</p>`))
          .join('');
        if (fold) {
          const openAttr = fold === '+' ? ' open' : '';
          html += `<details class="callout callout-${escapeHtml(type)}"${openAttr}><summary class="callout-title">${renderInline(title, noteTitleSet)}</summary><div class="callout-body">${innerHtml}</div></details>`;
        } else {
          html += `<div class="callout callout-${escapeHtml(type)}"><div class="callout-title">${renderInline(title, noteTitleSet)}</div><div class="callout-body">${innerHtml}</div></div>`;
        }
      } else {
        const bodyHtml = quoteLines.map((l) => `<p>${renderInline(l, noteTitleSet)}</p>`).join('');
        html += `<blockquote>${bodyHtml}</blockquote>`;
      }
      continue;
    }

    // Task checkbox
    const taskMatch = line.match(/^\s*[-*]\s+\[([ xX])\]\s+(.*)$/);
    if (taskMatch) {
      if (inOl) {
        html += '</ol>';
        inOl = false;
      }
      if (!inUl) {
        html += '<ul>';
        inUl = true;
      }
      const checked = taskMatch[1].toLowerCase() === 'x';
      html += `<li class="task-item">
        <input type="checkbox" class="md-checkbox" data-line="${absLineIndex}" ${checked ? 'checked' : ''} />
        <span class="${checked ? 'task-done' : ''}">${renderInline(taskMatch[2], noteTitleSet)}</span>
      </li>`;
      i++;
      continue;
    }

    // Unordered list
    const ulMatch = line.match(/^\s*[-*]\s+(.*)$/);
    if (ulMatch) {
      if (inOl) {
        html += '</ol>';
        inOl = false;
      }
      if (!inUl) {
        html += '<ul>';
        inUl = true;
      }
      html += `<li>${renderInline(ulMatch[1], noteTitleSet)}</li>`;
      i++;
      continue;
    }

    // Ordered list
    const olMatch = line.match(/^\s*\d+\.\s+(.*)$/);
    if (olMatch) {
      if (inUl) {
        html += '</ul>';
        inUl = false;
      }
      if (!inOl) {
        html += '<ol>';
        inOl = true;
      }
      html += `<li>${renderInline(olMatch[1], noteTitleSet)}</li>`;
      i++;
      continue;
    }

    // Normal paragraph
    closeLists();
    html += `<p>${renderInline(line, noteTitleSet)}</p>`;
    i++;
  }

  closeLists();
  return html || '<p class="empty-muted">Пустая заметка. Начните печатать слева...</p>';
}
