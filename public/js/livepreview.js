// Live Preview в стиле Obsidian: Markdown хранится как есть, а служебные символы скрыты.
import { EditorView, EditorState, StateField, StateEffect, Decoration, WidgetType, Annotation,
  keymap, drawSelection, placeholder, defaultKeymap, insertNewlineContinueMarkup, deleteMarkupBackward, markdown } from './vendor/cm.js';
import { renderBlockHtml, parseBlocks } from './markdown.js';
import { tools } from './tools.js';
import { extras } from './extras.js';
import { addBlockControls } from './blocks.js';

const external = Annotation.define();
const reveal = StateEffect.define();
const flash = StateEffect.define();
const focus = StateEffect.define();
let opts, view, currentId;

class Html extends WidgetType {
  constructor(key, build) { super(); this.key = key; this.build = build; }
  eq(o) { return o.key === this.key; }
  toDOM(v) { const d = document.createElement('span'); this.build(d, v); return d; }
  ignoreEvent() { return true; }
}

// Таблица редактируется прямо по ячейкам
function tableWidget(raw) {
  return new Html('t' + raw, (d, v) => {
    d.className = 'lp-block';
    d.innerHTML = renderBlockHtml({ type: 'table', raw }, opts.titles());
    const rows = raw.split('\n').filter((_, i) => i !== 1)
      .map((l) => l.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((c) => c.trim()));
    const aligns = raw.split('\n')[1].trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
    const side = (a = '') => (a.endsWith(':') ? (a.startsWith(':') ? 'center' : 'right') : 'left');
    const save = () => {
      const line = (r) => `| ${r.join(' | ')} |`;
      const next = [line(rows[0]), line(rows[0].map((_, i) => aligns[i] || '---')), ...rows.slice(1).map(line)].join('\n');
      const from = v.posAtDOM(d);
      if (next !== raw) v.dispatch({ changes: { from, to: from + raw.length, insert: next } });
      return next;
    };
    for (const [label, grow] of [['+ строка', () => rows.push(rows[0].map(() => ''))], ['+ столбец', () => rows.forEach((r, i) => r.push(i ? '' : 'Колонка'))]]) {
      const btn = document.createElement('button');
      btn.type = 'button'; btn.className = 'lp-add'; btn.textContent = label;
      btn.onclick = () => { grow(); save(); };
      d.append(btn);
    }
    let last = null;
    for (const [label, col] of [['− строка', false], ['− столбец', true]]) {
      const btn = document.createElement('button');
      btn.type = 'button'; btn.className = 'lp-add'; btn.textContent = label;
      btn.title = col ? 'Удалить столбец с курсором (сначала кликните в ячейку)' : 'Удалить строку с курсором (кроме заголовка)';
      btn.onmousedown = (e) => e.preventDefault();
      btn.onclick = () => {
        if (!last || !last.cell.matches(':focus')) return;
        const { r, c, cell } = last;
        if (col ? rows[0].length < 2 : r === 0) return;
        rows[r][c] = cell.textContent.replace(/\n/g, ' ').replace(/(?<!\\)\|/g, '\\|').trim();
        cell.onblur = null;
        if (col) rows.forEach((row) => row.splice(c, 1)); else rows.splice(r, 1);
        save();
      };
      d.append(btn);
    }
    // крестики у строки и столбца под курсором: удаляют сразу, выделять ячейку не нужно
    const at = { r: 0, c: 0 };
    const cross = (cls, title, apply) => {
      const x = document.createElement('button');
      x.type = 'button'; x.className = `lp-cross ${cls}`; x.textContent = '×'; x.title = title; x.hidden = true;
      x.onmousedown = (e) => e.preventDefault(); // чтобы набранное в ячейке не потерялось
      x.onclick = () => {
        const cell = document.activeElement;
        if (d.contains(cell) && cell.isContentEditable) {
          rows[cell.parentElement.rowIndex][cell.cellIndex] = cell.textContent.replace(/\n/g, ' ').replace(/(?<!\\)\|/g, '\\|').trim();
          cell.onblur = null;
        }
        apply(); save();
      };
      d.append(x);
      return x;
    };
    const delRow = cross('row', 'Удалить эту строку', () => rows.splice(at.r, 1));
    const delCol = cross('col', 'Удалить этот столбец', () => { aligns.splice(at.c, 1); rows.forEach((row) => row.splice(at.c, 1)); });
    const grip = (cls, title, drop) => {
      const g = cross(`grip ${cls}`, title, () => {});
      g.textContent = '⠿'; g.onclick = null;
      g.onpointerdown = (e) => {
        e.preventDefault();
        const from = { ...at };
        document.body.classList.add('lp-dragging');
        addEventListener('pointerup', (up) => {
          document.body.classList.remove('lp-dragging');
          const cell = document.elementFromPoint(up.clientX, up.clientY)?.closest('th, td');
          if (cell && d.contains(cell) && drop(from, cell.parentElement.rowIndex, cell.cellIndex, Math.hypot(up.clientX - e.clientX, up.clientY - e.clientY) < 4)) save();
        }, { once: true });
      };
      return g;
    };
    const shift = (list, a, b) => list.splice(b, 0, list.splice(a, 1)[0]);
    const moveRow = grip('row', 'Перетащите, чтобы переставить строку', (from, r) => {
      if (!r || r === from.r) return false;
      shift(rows, from.r, r); return true;
    });
    const moveCol = grip('col', 'Перетащите столбец. Клик меняет выравнивание', (from, r, c, click) => {
      while (aligns.length < rows[0].length) aligns.push('---');
      if (click) aligns[from.c] = { left: ':---:', center: '---:', right: '---' }[side(aligns[from.c])];
      else if (c === from.c) return false;
      else { rows.forEach((row) => shift(row, from.c, c)); shift(aligns, from.c, c); }
      return true;
    });
    d.addEventListener('pointerover', (e) => {
      const cell = e.target.closest('th, td');
      if (!cell) return;
      at.r = cell.parentElement.rowIndex; at.c = cell.cellIndex;
      const base = d.getBoundingClientRect(), box = cell.getBoundingClientRect(), table = d.querySelector('table').getBoundingClientRect();
      delRow.hidden = at.r === 0; delCol.hidden = rows[0].length < 2;
      delRow.style.left = `${Math.min(table.right, base.right - 10) - base.left - 10}px`;
      delRow.style.top = `${box.top - base.top + box.height / 2 - 10}px`;
      delCol.style.left = `${box.left - base.left + box.width / 2 - 10}px`;
      delCol.style.top = `${table.top - base.top - 10}px`;
      moveRow.hidden = at.r === 0; moveCol.hidden = false;
      moveRow.style.left = `${table.left - base.left - 10}px`; moveRow.style.top = delRow.style.top;
      moveCol.style.left = `${box.left - base.left + box.width / 2 - 34}px`; moveCol.style.top = delCol.style.top;
    });
    d.addEventListener('pointerleave', () => { delRow.hidden = delCol.hidden = moveRow.hidden = moveCol.hidden = true; });
    d.querySelectorAll('tr').forEach((tr, r) => [...tr.children].forEach((cell, c) => {
      cell.contentEditable = 'true';
      cell.style.textAlign = side(aligns[c]);
      cell.onfocus = () => { last = { r, c, cell }; cell.textContent = rows[r][c] || ''; };
      cell.onblur = () => {
        const val = cell.textContent.replace(/\n/g, ' ').replace(/(?<!\\)\|/g, '\\|').trim();
        if (val !== (rows[r][c] || '')) { rows[r][c] = val; save(); } else d.innerHTML && (cell.textContent = val);
      };
      cell.onkeydown = (e) => {
        const w = rows[0].length, i = r * w + c + (e.shiftKey ? -1 : 1);
        const to = e.key === 'Tab' ? [Math.floor(i / w), ((i % w) + w) % w] : e.key === 'Enter' || e.key === 'ArrowDown' ? [r + 1, c] : e.key === 'ArrowUp' ? [r - 1, c] : null;
        if (!to) return;
        e.preventDefault(); e.stopPropagation();
        const [y, x] = to, from = v.posAtDOM(d);
        rows[r][c] = cell.textContent.replace(/\n/g, ' ').replace(/(?<!\\)\|/g, '\\|').trim();
        cell.onblur = null;
        // Tab из пустой последней строки выходит из таблицы, а не плодит новые строки
        const exit = y < 0 || (y >= rows.length && (e.key === 'ArrowDown' || rows[rows.length - 1].every((t) => !t)));
        if (y >= rows.length && !exit) rows.push(rows[0].map(() => ''));
        const next = save();
        if (exit) {
          let pos = y < 0 ? from - 1 : from + next.length + 1;
          if (pos < 0 || pos > v.state.doc.length) {
            const at = y < 0 ? 0 : v.state.doc.length;
            v.dispatch({ changes: { from: at, insert: '\n' } });
            pos = y < 0 ? 0 : at + 1;
          }
          v.dispatch({ selection: { anchor: pos }, scrollIntoView: true });
          return v.focus();
        }
        requestAnimationFrame(() => {
          const box = [...v.contentDOM.querySelectorAll('.lp-block')].find((n) => n.querySelector('table') && v.posAtDOM(n) === from);
          box?.querySelectorAll('tr')[y]?.children[x]?.focus();
        });
      };
    }));
  });
}

function build(state, shown, focused) {
  const sel = state.selection.main;
  const near = (a, b) => focused && sel.from <= b && sel.to >= a;
  const out = [];
  const doc = state.doc;
  const hide = (from, to, widget) => to > from && out.push(Decoration.replace(widget ? { widget } : {}).range(from, to));
  const mark = (from, to, cls, attrs) => to > from && out.push(Decoration.mark({ class: cls, attributes: attrs }).range(from, to));
  const lineCls = (line, cls) => out.push(Decoration.line({ class: cls }).range(line.from));
  const blocks = parseBlocks(doc.toString());
  let inCode = null, callout = null;

  const skip = new Set();
  for (const b of blocks) {
    if (!['frontmatter', 'table', 'mermaid'].includes(b.type) || shown === doc.line(b.startLine + 1).from) continue;
    const from = doc.line(b.startLine + 1).from, to = doc.line(b.endLine + 1).to;
    const widget = b.type === 'table' ? tableWidget(b.raw) : new Html(b.raw, (d, v) => {
      d.className = 'lp-block';
      d.innerHTML = renderBlockHtml(b, opts.titles()) + '<button type="button" class="lp-edit">Изменить</button>';
      d.querySelector('.lp-edit').onclick = () => { v.dispatch({ effects: reveal.of(from), selection: { anchor: from } }); v.focus(); };
      if (b.type === 'mermaid') opts.mermaid(d);
    });
    out.push(Decoration.replace({ widget, block: true }).range(from, to));
    for (let n = b.startLine; n <= b.endLine; n++) skip.add(n);
  }

  for (let n = 1; n <= doc.lines; n++) {
    if (skip.has(n - 1)) continue;
    const line = doc.line(n), text = line.text;
    let off = 0, m;
    if (/^\s*(>\s*)*```/.test(text)) {
      lineCls(line, 'lp-code lp-fence');
      hide(line.from, line.to);
      inCode = inCode ? null : true;
      continue;
    }
    if (inCode) { lineCls(line, 'lp-code'); hide(line.from, line.from + (callout ? (text.match(/^(>\s?)+/)?.[0].length || 0) : 0)); continue; }
    if ((m = text.match(/^(?:>\s?)+/))) {
      off = m[0].length;
      const head = text.slice(off).match(/^\[!([\w-]+)\][+-]?\s*/);
      if (head) { callout = head[1].toLowerCase(); off += head[0].length; }
      lineCls(line, callout ? `lp-callout callout-${callout}${head ? ' lp-callout-head' : ''}` : 'lp-quote');
      hide(line.from, line.from + off, head && off === text.length ? new Html('c' + callout, (d) => { d.textContent = callout; }) : null);
    } else callout = null;
    let rest = text.slice(off);
    const at = line.from + off;
    rest = rest.replace(/!\[([^\]]*)\]\((data:image\/[^)\s]+|https?:[^)\s]+)\)/g, (s, alt, url, i) => {
      hide(at + i, at + i + s.length, new Html(url, (d) => { const img = document.createElement('img'); img.className = 'lp-img'; img.src = url; img.alt = alt; d.append(img); }));
      return ' '.repeat(s.length);
    });
    if (/^---+\s*$/.test(rest)) { hide(at, line.to, new Html('hr', (d) => { d.className = 'lp-hr'; })); continue; }
    if ((m = rest.match(/^(#{1,6})\s+/))) { lineCls(line, `lp-h lp-h${m[1].length}`); near(line.from, line.to) ? mark(at, at + m[0].length, 'lp-syn') : hide(at, at + m[0].length); }
    else if ((m = rest.match(/^(\s*)[-*]\s+\[([ xX])\]\s+/))) {
      const done = m[2] !== ' ', box = at + m[0].indexOf('[') + 1;
      hide(at + m[1].length, at + m[0].length, new Html(`x${done}${box}`, (d, v) => {
        d.innerHTML = `<input type="checkbox" class="md-checkbox" ${done ? 'checked' : ''}>`;
        d.firstChild.onchange = () => v.dispatch({ changes: { from: box, to: box + 1, insert: done ? ' ' : 'x' } });
      }));
      if (done) mark(at + m[0].length, line.to, 'task-done');
    } else if ((m = rest.match(/^(\s*)[-*]\s+/))) {
      hide(at + m[1].length, at + m[0].length, new Html('b', (d) => { d.className = 'lp-bullet'; }));
    }

    // Строчная разметка: [регулярка, класс, длина открывающего, длина закрывающего]
    const inline = [
      [/`[^`]+`/g, 'inline-code', () => 1, 1],
      [/\[\[[^\[\]]+\]\]/g, 'wikilink', (s) => (s.indexOf('|') > 0 ? s.indexOf('|') + 1 : 2), 2],
      [/\[[^\]]+\]\(https?:[^\s)]+\)/g, 'ext-link', () => 1, (s) => s.length - s.lastIndexOf('](')],
      [/\*\*[^*]+\*\*/g, 'lp-b', () => 2, 2], [/~~[^~]+~~/g, 'lp-s', () => 2, 2], [/==[^=]+==/g, 'lp-mark', () => 2, 2],
      [/(?<!\*)\*(?!\*)[^*]+\*(?!\*)/g, 'lp-i', () => 1, 1]
    ];
    for (const [re, cls, open, close] of inline) {
      for (const hit of rest.matchAll(re)) {
        const s = hit[0], a = at + hit.index, b = a + s.length;
        const o = open(s), c = typeof close === 'function' ? close(s) : close;
        const attrs = cls === 'wikilink' ? { 'data-wikilink': s.slice(2, -2).split(/\\?\||#/)[0].trim(), 'data-term': s.slice(2, -2).split(/\\?\||#/).pop().trim() }
          : cls === 'ext-link' ? { 'data-href': s.slice(s.lastIndexOf('](') + 2, -1) } : undefined;
        if (near(a, b)) { mark(a, a + o, 'lp-syn'); mark(b - c, b, 'lp-syn'); } else { hide(a, a + o); hide(b - c, b); } mark(a + o, b - c, cls, attrs);
        if (cls === 'inline-code' || cls === 'wikilink') rest = rest.slice(0, hit.index) + ' '.repeat(s.length) + rest.slice(hit.index + s.length);
      }
    }
    for (const hit of rest.matchAll(/(?<=^|\s)#[\p{L}\d_/-]*\p{L}[\p{L}\d_/-]*/gu)) mark(at + hit.index, at + hit.index + hit[0].length, 'tag-pill', { 'data-tag': hit[0].toLowerCase() });
  }
  return Decoration.set(out, true);
}

const preview = StateField.define({
  create: (s) => ({ shown: null, focused: false, deco: build(s, null, false) }),
  update(val, tr) {
    let shown = val.shown === null ? null : tr.changes.mapPos(val.shown);
    for (const e of tr.effects) if (e.is(reveal)) shown = e.value;
    if (shown !== null && tr.selection) {
      // прячем исходник снова, когда курсор ушёл из блока (пустая строка = конец блока)
      const d = tr.state.doc, a = d.lineAt(shown).number, b = d.lineAt(tr.state.selection.main.head).number;
      let inside = b >= a;
      for (let n = a; inside && n <= b; n++) if (!d.line(n).text.trim()) inside = false;
      if (!inside) shown = null;
    }
    let focused = val.focused;
    for (const e of tr.effects) if (e.is(focus)) focused = e.value;
    return tr.docChanged || tr.selection || focused !== val.focused || shown !== val.shown ? { shown, focused, deco: build(tr.state, shown, focused) } : val;
  },
  provide: (f) => [
    EditorView.decorations.from(f, (v) => v.deco),
    EditorView.atomicRanges.of((v) => v.state.field(f).deco.update({ filter: (a, b, d) => !d.spec.class }))
  ]
});

// Анимации: свежий текст проявляется, найденная строка подсвечивается
const effects = StateField.define({
  create: () => Decoration.none,
  update(set, tr) {
    set = set.map(tr.changes);
    if (tr.docChanged) set = Decoration.none;
    if (tr.isUserEvent('input.type')) tr.changes.iterChanges((_a, _b, from, to) => {
      if (to > from) set = Decoration.set([Decoration.mark({ class: 'lp-typed' }).range(from, to)]);
    });
    for (const e of tr.effects) if (e.is(flash)) set = Decoration.set([Decoration.line({ class: 'lp-flash' }).range(e.value)]);
    return set;
  },
  provide: (f) => EditorView.decorations.from(f)
});

const newState = (doc) => EditorState.create({ doc, extensions: [
  tools(() => opts.noteTitles()), extras, EditorView.focusChangeEffect.of((_, on) => focus.of(on)), preview, effects, markdown(), drawSelection(), EditorView.lineWrapping, placeholder('Начните писать…'),
  keymap.of([{ key: 'Enter', run: insertNewlineContinueMarkup }, { key: 'Backspace', run: deleteMarkupBackward }, ...defaultKeymap]),
  EditorView.updateListener.of((u) => {
    if (u.docChanged && !u.transactions.some((t) => t.annotation(external))) opts.onChange(u.state.doc.toString());
    if (u.focusChanged && !u.view.hasFocus) opts.onBlur();
  }),
  EditorView.domEventHandlers({ mousedown(e) {
    const t = e.target.closest('[data-wikilink],[data-tag],[data-href]');
    if (!t) return false;
    e.preventDefault();
    if (t.dataset.href) window.open(t.dataset.href, '_blank', 'noopener');
    else opts.onLink(t.dataset);
    return true;
  } })
] });

export const editorView = () => view;

export function showNote(host, note, options) {
  opts = options;
  const text = (note.content || '').replace(/\r\n/g, '\n');
  if (!view || !host.contains(view.dom)) {
    host.innerHTML = '';
    view = new EditorView({ state: newState(text), parent: host });
    addBlockControls(view, host, () => opts.checkpoint());
    // клик ниже текста всегда даёт новую строку, даже если заметка кончается таблицей или кодом
    host.addEventListener('mousedown', (e) => {
      const end = view.state.doc.length;
      if (e.button !== 0 || e.clientY <= view.documentTop + view.lineBlockAt(end).bottom) return;
      e.preventDefault(); e.stopPropagation();
      const add = view.state.doc.line(view.state.doc.lines).text ? '\n' : '';
      view.dispatch({ changes: { from: end, insert: add }, selection: { anchor: end + add.length }, scrollIntoView: true });
      view.focus();
    }, true);
    currentId = note.id;
  } else if (currentId !== note.id) {
    currentId = note.id;
    view.setState(newState(text));
    view.dom.animate([{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }], { duration: 220, easing: 'ease-out' });
  } else {
    const old = view.state.doc.toString();
    if (old === text) return;
    let a = 0, b = 0;
    while (a < old.length && old[a] === text[a]) a++;
    while (b < Math.min(old.length, text.length) - a && old[old.length - 1 - b] === text[text.length - 1 - b]) b++;
    view.dispatch({ changes: { from: a, to: old.length - b, insert: text.slice(a, text.length - b) }, annotations: external.of(true) });
  }
}

export function flashLine(n) {
  if (!view) return;
  const from = view.state.doc.line(Math.min(Math.max(1, n), view.state.doc.lines)).from;
  view.dispatch({ effects: [flash.of(from), EditorView.scrollIntoView(from, { y: 'center' })] });
}
export const cursorLine = () => (view ? view.state.doc.lineAt(view.state.selection.main.head).number : 1);

// Тот же интерфейс, что у textarea, чтобы работали кнопки панели инструментов
export const toolbarTarget = () => view && {
  get value() { return view.state.doc.toString(); },
  get selectionStart() { return view.state.selection.main.from; },
  get selectionEnd() { return view.state.selection.main.to; },
  setRangeText(insert, from, to, mode) {
    const head = view.state.selection.main.head;
    view.dispatch({ changes: { from, to, insert }, selection: mode === 'select' ? { anchor: from, head: from + insert.length }
      : { anchor: head >= from ? head + insert.length : head } });
  },
  focus: () => view.focus(),
  dispatchEvent() {}
};
