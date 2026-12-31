// Инструменты редактора: форматирование, меню «/», подсказки [[ и панель над выделением
import { EditorView, keymap } from './vendor/cm.js';

const PREFIX = /^(\s*)(#{1,6}\s+|[-*]\s+\[[ xX]\]\s+|[-*]\s+|\d+\.\s+|>\s*(?:\[![\w-]+\][+-]?\s*)?)?/;

export function toggleWrap(v, a, b) {
  let { from, to } = v.state.selection.main;
  if (from === to) { const w = v.state.wordAt(from); if (w) ({ from, to } = w); }
  const d = v.state.doc, sel = d.sliceString(from, to);
  const star = a === '*' && d.sliceString(from - 2, from) === '**' && d.sliceString(from - 3, from) !== '***';
  if (!star && d.sliceString(from - a.length, from) === a && d.sliceString(to, to + b.length) === b) {
    v.dispatch({ changes: [{ from: from - a.length, to: from }, { from: to, to: to + b.length }], selection: { anchor: from - a.length, head: to - a.length } });
  } else if (sel.length >= a.length + b.length && sel.startsWith(a) && sel.endsWith(b)) {
    v.dispatch({ changes: { from, to, insert: sel.slice(a.length, -b.length) }, selection: { anchor: from, head: to - a.length - b.length } });
  } else {
    const text = sel || 'текст';
    v.dispatch({ changes: { from, to, insert: a + text + b }, selection: { anchor: from + a.length, head: from + a.length + text.length } });
  }
  v.focus();
}

export function setPrefix(v, prefix) {
  const { from, to, head } = v.state.selection.main, d = v.state.doc, lines = [];
  for (let n = d.lineAt(from).number; n <= d.lineAt(to).number; n++) lines.push(d.line(n));
  const off = lines.every((l) => (l.text.match(PREFIX)[2] || '') === prefix);
  const changes = v.state.changes(lines.map((l, i) => {
    const m = l.text.match(PREFIX);
    return { from: l.from + m[1].length, to: l.from + m[0].length, insert: off ? '' : prefix === '1. ' ? `${i + 1}. ` : prefix };
  }));
  v.dispatch({ changes, selection: from === to ? { anchor: changes.mapPos(head, 1) } : v.state.selection.map(changes) });
  v.focus();
}

// Tab всегда остаётся в тексте: иначе браузер переводит фокус в таблицу ниже
function indent(v, dir) {
  const { from, to, head } = v.state.selection.main, d = v.state.doc, line = d.lineAt(head);
  const list = /^\s*([-*]|\d+\.)\s/.test(line.text);
  if (dir > 0 && !list && from === to) v.dispatch(v.state.replaceSelection('  '));
  else {
    const changes = [];
    for (let n = d.lineAt(from).number; n <= d.lineAt(to).number; n++) {
      const l = d.line(n), cut = Math.min(2, l.text.match(/^ */)[0].length);
      if (dir > 0) changes.push({ from: l.from, insert: '  ' }); else if (cut) changes.push({ from: l.from, to: l.from + cut });
    }
    v.dispatch({ changes });
  }
  return true;
}

const COMMANDS = [
  ['Заголовок 1', '# '], ['Заголовок 2', '## '], ['Заголовок 3', '### '], ['Список', '- '], ['Нумерованный список', '1. '],
  ['Задача', '- [ ] '], ['Цитата', '> '], ['Совет (callout)', '> [!tip] '], ['Важное (callout)', '> [!important] '],
  ['Таблица', '| Колонка 1 | Колонка 2 |\n| --- | --- |\n|  |  |\n'], ['Разделитель', '---\n'],
  ['Блок кода', '```\nкод\n```\n'], ['Диаграмма', '```mermaid\ngraph TD\n  A[Начало] --> B[Конец]\n```\n']
];
const BAR = [['Жирный', '**', '**'], ['Курсив', '*', '*'], ['Зачеркнуть', '~~', '~~'], ['Маркер', '==', '=='], ['Код', '`', '`'], ['Ссылка', '[[', ']]']];

export function tools(titles) {
  let menu, items = [], active = 0;
  const close = () => { menu?.remove(); menu = null; items = []; };
  const paint = () => [...menu.children].forEach((c, i) => {
    c.classList.toggle('active', i === active);
    if (i === active) c.scrollIntoView({ block: 'nearest' });
  });
  const show = (v, pos, list, bar) => {
    close();
    if (!list.length) return;
    items = bar ? [] : list; active = 0;
    menu = document.createElement('div');
    menu.className = bar ? 'lp-menu lp-bar' : 'lp-menu';
    for (const it of list) {
      const btn = document.createElement('button');
      btn.type = 'button'; btn.textContent = it.label;
      if (it.tip) btn.title = it.tip;
      btn.onmousedown = (e) => { e.preventDefault(); it.run(); };
      menu.append(btn);
    }
    document.body.append(menu);
    const c = v.coordsAtPos(pos);
    if (!c) return close();
    const h = menu.offsetHeight, above = bar ? c.top > h + 8 : c.bottom + h > innerHeight;
    menu.style.left = `${Math.max(8, Math.min(c.left, innerWidth - menu.offsetWidth - 8))}px`;
    menu.style.top = `${above ? c.top - h - 6 : c.bottom + 6}px`;
    if (!bar) paint();
  };
  const refresh = (v, typed) => {
    const { from, to, head } = v.state.selection.main;
    if (!v.hasFocus) return close();
    if (from !== to) return show(v, from, BAR.map(([label, a, b]) => ({ label, tip: `${label}: применить или снять`, run: () => toggleWrap(v, a, b) })), true);
    if (!typed) return close();
    const line = v.state.doc.lineAt(head), before = line.text.slice(0, head - line.from);
    let m;
    if ((m = before.match(/^\/([^/]*)$/))) {
      show(v, head, COMMANDS.filter(([n]) => n.toLowerCase().includes(m[1].toLowerCase())).map(([label, text]) => ({ label, run: () => {
        close();
        v.dispatch({ changes: { from: line.from, to: head, insert: text }, selection: { anchor: line.from + (text.startsWith('|') ? 2 : text.startsWith('```') ? text.indexOf('\n') + 1 : text.length) } });
      } })));
    } else if ((m = before.match(/\[\[([^\[\]]*)$/))) {
      const q = m[1].toLowerCase();
      show(v, head, titles().filter((t) => t.toLowerCase().includes(q)).slice(0, 8).map((label) => ({ label, run: () => {
        close();
        const end = v.state.sliceDoc(head, head + 2) === ']]' ? head + 2 : head;
        v.dispatch({ changes: { from: head - q.length - 2, to: end, insert: `[[${label}]]` }, selection: { anchor: head - q.length + label.length + 2 } });
      } })));
    } else close();
  };
  const move = (d) => () => { if (!items.length) return false; active = (active + d + items.length) % items.length; paint(); return true; };
  const pick = () => { if (!items.length) return false; items[active].run(); return true; };
  return [
    // «[]» и пробел в начале строки сразу превращаются в задачу
    EditorView.inputHandler.of((v, from, to, text) => {
      const line = v.state.doc.lineAt(from), m = text === ' ' && line.text.slice(0, from - line.from).match(/^(\s*)(?:- )?\[ ?\]$/);
      if (!m) return false;
      const insert = `${m[1]}- [ ] `;
      v.dispatch({ changes: { from: line.from, to, insert }, selection: { anchor: line.from + insert.length }, userEvent: 'input.type' });
      return true;
    }),
    keymap.of([
      { key: 'Mod-Enter', run: (v) => {
        const line = v.state.doc.lineAt(v.state.selection.main.head), m = line.text.match(/^\s*[-*]\s+\[([ xX])\]/);
        if (!m) setPrefix(v, '- [ ] ');
        else { const at = line.from + m[0].length - 2; v.dispatch({ changes: { from: at, to: at + 1, insert: m[1] === ' ' ? 'x' : ' ' } }); }
        return true;
      } },
      { key: 'ArrowDown', run: move(1) }, { key: 'ArrowUp', run: move(-1) }, { key: 'Enter', run: pick },
      { key: 'Tab', run: (v) => pick() || indent(v, 1), shift: (v) => indent(v, -1) },
      { key: 'Escape', run: () => { const open = !!menu; close(); return open; } }
    ]),
    EditorView.updateListener.of((u) => {
      if (!u.docChanged && !u.selectionSet && !u.focusChanged) return;
      const typed = u.transactions.some((t) => t.isUserEvent('input') || t.isUserEvent('delete'));
      requestAnimationFrame(() => {
        refresh(u.view, typed);
        const s = u.view.state, sel = s.selection.main, line = s.doc.lineAt(sel.head);
        const prefix = line.text.match(PREFIX)[2] || '';
        document.querySelectorAll('#formattingToolbar [data-prefix]').forEach((b) => b.classList.toggle('on', prefix === b.dataset.prefix));
      });
    }),
    EditorView.domEventHandlers({ scroll: close, blur: close })
  ];
}
