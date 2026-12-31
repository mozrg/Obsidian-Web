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
    const stripped = line.replace(/^(>\s*)+/, '');
    const m = stripped.match(/^(#{1,3})\s+(.+)$/);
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

export function renderInline(text, noteTitleSet) {
  // 1. Protect inline code spans first so `[[example]]` inside code stays literal
  const codeTokens = [];
  let pre = String(text || '').replace(/`([^`]+)`/g, (_, code) => {
    const idx = codeTokens.length;
    codeTokens.push(`<code class="inline-code">${escapeHtml(code)}</code>`);
    return `\u0000CODE${idx}\u0000`;
  });

  pre = pre.replace(/!\[([^\]]*)\]\((data:image\/[^)\s]+|https?:[^)\s]+)\)/g, (_, alt, url) => {
    codeTokens.push(`<img class="lp-img" src="${escapeHtml(url)}" alt="${escapeHtml(alt)}">`);
    return `\u0000CODE${codeTokens.length - 1}\u0000`;
  });

  // 2. Protect wikilinks BEFORE HTML escaping so "&" (e.g. "Relics & Synergies")
  // matches noteTitleSet accurately and never double-escapes to "&amp;".
  const wikilinkTokens = [];
  pre = pre.replace(/\[\[([^\[\]]+)\]\]/g, (_, rawInner) => {
    const parts = rawInner.split(/\\?\|/);
    const targetAndHash = parts[0].trim();
    const display = (parts[1] || targetAndHash).trim();
    const [targetTitle] = targetAndHash.split('#');
    const cleanTarget = targetTitle.trim();
    const exists = noteTitleSet.has(cleanTarget.toLowerCase());
    const cls = exists ? 'wikilink' : 'wikilink unresolved';
    const idx = wikilinkTokens.length;
    wikilinkTokens.push(
      `<a href="#" class="${cls}" data-wikilink="${escapeHtml(cleanTarget)}">${escapeHtml(display)}</a>`
    );
    return `\u0000WIKI${idx}\u0000`;
  });

  let html = escapeHtml(pre);

  html = html.replace(
    /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
    '<a class="ext-link" href="$2" target="_blank" rel="noopener noreferrer">$1</a>'
  );

  html = html.replace(/==([^=]+)==/g, '<mark>$1</mark>');
  html = html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  html = html.replace(/\*([^*]+)\*/g, '<em>$1</em>');
  html = html.replace(/~~([^~]+)~~/g, '<del>$1</del>');

  html = html.replace(/(^|\s)(#[а-яА-ЯёЁa-zA-Z0-9_/-]+)/g, (full, space, tag) => {
    if (!/[а-яА-ЯёЁa-zA-Z]/.test(tag)) return full;
    return `${space}<span class="tag-pill" data-tag="${escapeHtml(tag.toLowerCase())}">${tag}</span>`;
  });

  html = html.replace(/\u0000WIKI(\d+)\u0000/g, (_, idx) => wikilinkTokens[Number(idx)]);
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
  if (/^\s*\|\s*:?-+:?\s*\|\s*$/.test(line)) return true; // один столбец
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

// ============================================================================
// Lossless Block Parser & Recursive Block-in-Block Tree
// ============================================================================
export function parseBlocks(content, allowFrontmatter = true) {
  const normalized = (content || '').replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  const blocks = [];
  let i = 0;

  if (allowFrontmatter && lines[0] === '---') {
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

const CALLOUT_HEAD_RE = /^>\s*\[!([a-zA-Z0-9_-]+)\]([+-])?\s*(.*)$/;

function stripOneQuotePrefix(line) {
  return line.replace(/^\s*>\s?/, '');
}

function addQuotePrefix(text) {
  return String(text || '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => (line === '' ? '>' : `> ${line}`))
    .join('\n');
}

/**
 * Parses a Markdown document into a recursive block tree where Obsidian Callout
 * blocks (`> [!type] Title`) act as interactive containers holding nested child blocks.
 */
export function parseBlockTree(content, baseLineOffset = 0, parentPath = '', depth = 0) {
  const flatBlocks = parseBlocks(content, depth === 0);
  return flatBlocks.map((block, idx) => {
    const nodePath = parentPath ? `${parentPath}.${idx}` : String(idx);
    const absStartLine = baseLineOffset + block.startLine;
    const absEndLine = baseLineOffset + block.endLine;

    if (block.type === 'quote' && depth < 5) {
      const rawLines = block.raw.split('\n');
      const headMatch = rawLines[0].trim().match(CALLOUT_HEAD_RE);
      if (headMatch) {
        const calloutType = headMatch[1].toLowerCase();
        const fold = headMatch[2] || '+';
        const title = headMatch[3] || '';
        const innerLines = rawLines.slice(1).map(stripOneQuotePrefix);
        const innerRaw = innerLines.join('\n');
        const children = innerRaw.trim()
          ? parseBlockTree(innerRaw, absStartLine + 1, nodePath, depth + 1)
          : [];

        return {
          ...block,
          path: nodePath,
          depth,
          startLine: absStartLine,
          endLine: absEndLine,
          localStartLine: block.startLine,
          localEndLine: block.endLine,
          isContainer: true,
          calloutType,
          fold,
          title,
          innerRaw,
          children
        };
      }
    }

    return {
      ...block,
      path: nodePath,
      depth,
      startLine: absStartLine,
      endLine: absEndLine,
      localStartLine: block.startLine,
      localEndLine: block.endLine,
      isContainer: false,
      children: []
    };
  });
}

export function flattenBlockTree(tree) {
  const out = [];
  for (const node of tree) {
    out.push(node);
    if (node.isContainer && node.children?.length) {
      out.push(...flattenBlockTree(node.children));
    }
  }
  return out;
}

export function getNodeByPath(tree, targetPath) {
  if (!targetPath) return null;
  const parts = String(targetPath).split('.').map(Number);
  let list = tree;
  let current = null;
  for (const idx of parts) {
    if (!Array.isArray(list) || !list[idx]) return null;
    current = list[idx];
    list = current.children;
  }
  return current;
}

function serializeContainerNode(node) {
  const foldSign = node.fold === '-' ? '-' : '+';
  const header = `> [!${node.calloutType || 'note'}]${foldSign}${node.title ? ` ${node.title}` : ''}`;
  const childRaws = (node.children || []).map(serializeNodeRaw).filter((r) => r.trim() !== '');
  if (childRaws.length === 0) return header;
  return `${header}\n${addQuotePrefix(childRaws.join('\n\n'))}`;
}

function serializeNodeRaw(node) {
  if (node.isContainer) {
    return serializeContainerNode(node);
  }
  return node.raw;
}

function serializeTreeList(nodes) {
  return nodes
    .map(serializeNodeRaw)
    .filter((s) => s.trim() !== '')
    .join('\n\n');
}

function cloneTree(nodes) {
  return nodes.map((n) => ({
    ...n,
    children: n.children ? cloneTree(n.children) : []
  }));
}

function getParentListAndIndex(tree, targetPath) {
  const parts = String(targetPath).split('.').map(Number);
  if (parts.length === 1) {
    return { parent: null, list: tree, index: parts[0] };
  }
  const parentPath = parts.slice(0, -1).join('.');
  const parent = getNodeByPath(tree, parentPath);
  if (!parent || !parent.isContainer) return null;
  return { parent, list: parent.children, index: parts[parts.length - 1] };
}

function promoteNodeToContainer(node) {
  if (node.isContainer) return node;

  const lines = node.raw.split('\n');
  let title = '';
  let leftoverChildren = [];

  if (node.type === 'h1' || node.type === 'h2' || node.type === 'h3') {
    title = lines[0].replace(/^#{1,3}\s+/, '').trim();
  } else if (node.type === 'paragraph' && lines.length === 1 && lines[0].length <= 120) {
    title = lines[0].trim();
  } else if (node.type === 'quote') {
    const cleanFirst = stripOneQuotePrefix(lines[0]).trim();
    title = cleanFirst.slice(0, 80) || 'Вложенный блок';
    const rest = lines.slice(1).map(stripOneQuotePrefix).join('\n').trim();
    if (rest) leftoverChildren = parseBlockTree(rest, 0, '', (node.depth || 0) + 1);
  } else {
    // Keep original table/list/code/multi-line paragraph intact as first child inside the new container!
    const preview = lines[0]
      .replace(/^[-*]\s+(\[[ xX]\]\s+)?/, '')
      .replace(/^\|/, '')
      .trim()
      .slice(0, 64);
    title = preview || 'Группа блоков';
    leftoverChildren = [
      {
        ...node,
        isContainer: false,
        children: []
      }
    ];
  }

  return {
    ...node,
    type: 'quote',
    isContainer: true,
    calloutType: 'note',
    fold: '+',
    title: title || 'Группа блоков',
    children: leftoverChildren
  };
}

/**
 * Replaces the lines of a single block in the full document losslessly.
 * Works for top-level blocks AND nested blocks at any depth!
 */
export function replaceBlockInContent(content, block, newRaw, { removeIfEmpty = false } = {}) {
  const normalized = (content || '').replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  const deleteCount = block.endLine - block.startLine + 1;
  const depth = block.depth || 0;
  const prefix = depth > 0 ? '> '.repeat(depth) : '';
  const emptyPrefix = depth > 0 ? '>'.repeat(depth).split('').join(' ').replace(/\s+$/, '') : '';

  const rawLines = newRaw.replace(/\r\n/g, '\n').split('\n');

  if (removeIfEmpty && newRaw.trim() === '') {
    lines.splice(block.startLine, deleteCount);
    const curBlank = depth > 0 ? emptyPrefix : '';
    if (
      lines[block.startLine] !== undefined &&
      lines[block.startLine].trim() === curBlank &&
      lines[block.startLine - 1] !== undefined &&
      lines[block.startLine - 1].trim() === curBlank
    ) {
      lines.splice(block.startLine, 1);
    }
    return lines.join('\n');
  }

  const formattedReplacement = rawLines.map((l) => {
    if (depth === 0) return l;
    return l === '' ? emptyPrefix : `${prefix}${l}`;
  });

  lines.splice(block.startLine, deleteCount, ...formattedReplacement);
  return lines.join('\n');
}

/**
 * Moves a block (top-level or nested) before, after, or INSIDE any other block.
 */
export function moveBlockByPath(content, sourcePath, targetPath, position = 'after') {
  if (!sourcePath || !targetPath || sourcePath === targetPath) return null;
  // Never drop a container inside one of its own descendants
  if (targetPath.startsWith(`${sourcePath}.`)) return null;

  const tree = cloneTree(parseBlockTree(content));
  const srcInfo = getParentListAndIndex(tree, sourcePath);
  const tgtInfo = getParentListAndIndex(tree, targetPath);
  if (!srcInfo || !tgtInfo) return null;

  const srcNode = srcInfo.list[srcInfo.index];
  const tgtNode = tgtInfo.list[tgtInfo.index];
  if (!srcNode || !tgtNode) return null;

  // Keep YAML frontmatter pinned at top
  if (srcNode.type === 'frontmatter') return null;
  if (tgtNode.type === 'frontmatter' && (position === 'before' || position === 'inside')) {
    return null;
  }

  // Mark target with temporary symbol before splicing source so indices never desync!
  const marker = Symbol('dropTarget');
  tgtNode[marker] = true;

  // Remove source node from old parent list
  srcInfo.list.splice(srcInfo.index, 1);

  // Locate target again in mutated tree
  function findMarked(list, parent = null) {
    for (let i = 0; i < list.length; i++) {
      if (list[i][marker]) {
        delete list[i][marker];
        return { parent, list, index: i, node: list[i] };
      }
      if (list[i].isContainer && list[i].children?.length) {
        const found = findMarked(list[i].children, list[i]);
        if (found) return found;
      }
    }
    return null;
  }

  const located = findMarked(tree);
  if (!located) return null;

  if (position === 'inside') {
    const container = promoteNodeToContainer(located.node);
    container.fold = '+';
    container.children.push(srcNode);
    located.list[located.index] = container;
  } else if (position === 'before') {
    located.list.splice(located.index, 0, srcNode);
  } else {
    located.list.splice(located.index + 1, 0, srcNode);
  }

  return serializeTreeList(tree);
}

/**
 * Adds a brand new child block inside any target block (promoting it to a container if needed).
 */
export function addChildBlockInside(content, targetPath, initialRaw = 'Новый вложенный блок') {
  const tree = cloneTree(parseBlockTree(content));
  const loc = getParentListAndIndex(tree, targetPath);
  if (!loc || !loc.list[loc.index]) return null;
  if (loc.list[loc.index].type === 'frontmatter') return null;

  const container = promoteNodeToContainer(loc.list[loc.index]);
  container.fold = '+';
  const childIdx = container.children.length;
  container.children.push({
    type: 'paragraph',
    isContainer: false,
    raw: initialRaw,
    children: []
  });
  loc.list[loc.index] = container;

  return {
    content: serializeTreeList(tree),
    newChildPath: `${targetPath}.${childIdx}`
  };
}

/**
 * Lifts a nested child block out right after its parent container.
 */
export function extractBlockFromParent(content, childPath) {
  const parts = String(childPath).split('.');
  if (parts.length < 2) return null;
  const parentPath = parts.slice(0, -1).join('.');
  return moveBlockByPath(content, childPath, parentPath, 'after');
}

/**
 * Deletes any block (top-level or nested) by its tree path cleanly.
 */
export function deleteBlockByPath(content, targetPath) {
  if (!targetPath) return null;
  const tree = cloneTree(parseBlockTree(content));
  const loc = getParentListAndIndex(tree, targetPath);
  if (!loc || !loc.list[loc.index]) return null;
  if (loc.list[loc.index].type === 'frontmatter') return null;

  loc.list.splice(loc.index, 1);
  return serializeTreeList(tree);
}

/**
 * Toggles fold state (`+` <-> `-`) on a container block.
 */
export function toggleContainerFold(content, containerPath) {
  const tree = cloneTree(parseBlockTree(content));
  const node = getNodeByPath(tree, containerPath);
  if (!node || !node.isContainer) return null;
  node.fold = node.fold === '-' ? '+' : '-';
  return serializeTreeList(tree);
}

/**
 * Renames a container block header title while preserving all nested children.
 */
export function renameContainerTitle(content, containerPath, newTitle) {
  const tree = cloneTree(parseBlockTree(content));
  const node = getNodeByPath(tree, containerPath);
  if (!node || !node.isContainer) return null;
  node.title = String(newTitle || '').trim() || 'Группа блоков';
  return serializeTreeList(tree);
}

/**
 * Short plain-text label for drag ghost previews.
 */
export function getBlockPreviewLabel(block) {
  if (!block) return 'Блок';
  if (block.isContainer) return block.title || 'Контейнер';
  const first = (block.raw || '')
    .split('\n')
    .map((l) => l.trim())
    .find(Boolean) || 'Блок';
  return first
    .replace(/^#{1,3}\s+/, '')
    .replace(/^[-*]\s+(\[[ xX]\]\s+)?/, '')
    .replace(/^>\s*/, '')
    .slice(0, 56);
}

// ============================================================================
// Block HTML Rendering
// ============================================================================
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
    const codeText = bodyLines.join('\n');
    const isPromptBlock = lang === 'text' && codeText.length >= 60;
    const promptActions = isPromptBlock
      ? `<div class="code-quick-bar">
          <button type="button" class="code-quick-btn" data-copy-code="1" title="Скопировать промпт">Копировать</button>
          <button type="button" class="code-quick-btn ai" data-ai-image-prompt="1" title="Сгенерировать арт через Google AI Studio">✦ Сгенерировать арт</button>
        </div>`
      : `<div class="code-quick-bar">
          <button type="button" class="code-quick-btn" data-copy-code="1" title="Скопировать код">Копировать</button>
        </div>`;
    return `<div class="code-wrap">${promptActions}<pre><code class="lang-${escapeHtml(lang || 'text')}">${escapeHtml(codeText)}</code></pre></div>`;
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
    if (block.isContainer) {
      const innerHtml = (block.children || []).map((c) => renderBlockHtml(c, noteTitleSet)).join('\n');
      const openAttr = block.fold === '-' ? '' : ' open';
      return `<details class="callout callout-${escapeHtml(block.calloutType)}"${openAttr}><summary class="callout-title">${renderInline(block.title || block.calloutType.toUpperCase(), noteTitleSet)}</summary><div class="callout-body">${innerHtml}</div></details>`;
    }
    const quoteLines = lines.map((l) => l.trim().replace(/^>\s?/, ''));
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
  const tree = parseBlockTree(content);
  if (tree.length === 0) {
    return '<p class="empty-muted">Пустая заметка. Нажмите, чтобы начать писать...</p>';
  }
  return tree.map((b) => renderBlockHtml(b, noteTitleSet)).join('\n');
}
