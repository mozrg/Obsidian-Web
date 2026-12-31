// Блоки: каждая строка или пункт списка — отдельный блок (с вложенными пунктами); код, таблица, цитата — целиком
import { flyBack } from './dnd.js';
import { setPrefix, toggleWrap } from './tools.js';
import { popup, copy, closeMenu } from './ctxmenu.js';

const LIST = /^(\s*)([-*]|\d+\.)\s/;
const depth = (s) => s.match(/^\s*/)[0].length;

export function units(lines) {
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim(), a = i;
    let b = i, type = 'line';
    if (!t) continue;
    if (i === 0 && t === '---' && lines.indexOf('---', 1) > 0) { i = lines.indexOf('---', 1); continue; }
    if (t.startsWith('```')) {
      const fence = t.match(/^`+/)[0];
      do b++; while (b < lines.length - 1 && !lines[b].trim().startsWith(fence));
      b = Math.min(b, lines.length - 1); type = 'block'; i = b;
    } else if (t.startsWith('>')) {
      while (lines[b + 1]?.trim().startsWith('>')) b++;
      type = 'block'; i = b;
    } else if (t.includes('|') && /^[\s|:-]+-[\s|:-]*$/.test(lines[i + 1] || '')) {
      while (lines[b + 1]?.includes('|')) b++;
      type = 'block'; i = b;
    } else if (LIST.test(lines[i])) {
      while (lines[b + 1]?.trim() && depth(lines[b + 1]) > depth(lines[i])) b++;
      type = 'list'; // вложенные пункты получают и собственную ручку
    }
    out.push({ a, b, type });
  }
  return out;
}

// Переносит только нужные строки: остальной текст заметки не переписывается
export function moveLines(lines, src, at, indent) {
  let part = lines.slice(src.a, src.b + 1);
  const rest = [...lines.slice(0, src.a), ...lines.slice(src.b + 1)];
  if (at > src.a) at = Math.max(src.a, at - part.length);
  if (rest[src.a - 1] === '' && !rest[src.a]) { rest.splice(src.a - 1, 1); if (at >= src.a) at--; }
  if (src.type === 'list' && indent !== undefined) {
    const d = indent - depth(part[0]);
    part = part.map((l) => ' '.repeat(Math.max(0, depth(l) + d)) + l.trimStart());
  }
  const apart = (x, y) => x?.trim() && y?.trim() && !(LIST.test(x) && LIST.test(y));
  if (apart(rest[at - 1], part[0])) part.unshift('');
  if (apart(part[part.length - 1], rest[at])) part.push('');
  rest.splice(at, 0, ...part);
  return rest.join('\n');
}

const el = (tag, cls, parent, text = '') => {
  const n = document.createElement(tag);
  n.className = cls; n.textContent = text; parent.append(n);
  return n;
};

export function addBlockControls(v, host, checkpoint) {
  const hover = el('div', 'lp-hover', host), bar = el('div', 'lp-controls', host);
  const plus = el('button', '', bar, '+'), grip = el('button', 'lp-grip', bar, '⠿');
  plus.type = grip.type = 'button';
  plus.title = 'Новый блок ниже';
  grip.title = 'Перетащите, чтобы переместить. Клик открывает меню';
  hover.hidden = bar.hidden = true;
  let cur = null, dragging = false;
  const lines = () => v.state.doc.toString().split('\n');
  const rect = (u) => ({
    top: v.documentTop + v.lineBlockAt(v.state.doc.line(u.a + 1).from).top,
    bottom: v.documentTop + v.lineBlockAt(v.state.doc.line(u.b + 1).to).bottom
  });
  const apply = (text) => { checkpoint(); v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: text } }); hover.hidden = bar.hidden = true; };
  host.addEventListener('pointermove', (e) => {
    if (dragging || document.querySelector('.lp-ctx') || bar.contains(e.target)) return;
    const u = units(lines()).filter((x) => { const r = rect(x); return e.clientY >= r.top && e.clientY < r.bottom; }).pop();
    cur = u || null;
    hover.hidden = bar.hidden = !u;
    if (!u) return;
    const r = rect(u), base = host.getBoundingClientRect().top;
    hover.style.top = `${r.top - base}px`; hover.style.height = `${r.bottom - r.top}px`;
    bar.style.top = `${r.top - base + Math.max(0, (Math.min(v.defaultLineHeight, r.bottom - r.top) - 24) / 2)}px`;
  });
  host.addEventListener('pointerleave', () => { if (!document.querySelector('.lp-ctx') && !dragging) hover.hidden = bar.hidden = true; });

  plus.onclick = () => {
    if (!cur) return;
    checkpoint();
    const at = v.state.doc.line(cur.b + 1).to, text = cur.type === 'list' ? '\n/' : '\n\n/';
    v.focus();
    v.dispatch({ changes: { from: at, insert: text }, selection: { anchor: at + text.length }, userEvent: 'input.type', scrollIntoView: true });
  };

  function blockItems(u) {
    const all = units(lines()), i = all.findIndex((x) => x.a === u.a);
    const swap = (other, after) => apply(moveLines(lines(), u, after ? other.b + 1 : other.a));
    const prev = all.slice(0, i).reverse().find((x) => x.b < u.a), next = all.find((x) => x.a > u.b);
    const turn = (p) => () => { checkpoint(); v.dispatch({ selection: { anchor: v.state.doc.line(u.a + 1).to } }); setPrefix(v, p); };
    const items = [
      ...(u.type === 'block' ? [] : [['Обычный текст', turn('')], ['Заголовок', turn('## ')], ['Список', turn('- ')], ['Задача', turn('- [ ] ')]]),
      ['Дублировать', () => { const l = lines(); l.splice(u.b + 1, 0, ...(u.type === 'list' ? [] : ['']), ...l.slice(u.a, u.b + 1)); apply(l.join('\n')); }],
      ...(prev ? [['Переместить выше', () => swap(prev, false)]] : []),
      ...(next ? [['Переместить ниже', () => swap(next, true)]] : []),
      ['Удалить', () => { const l = lines(); l.splice(u.a, u.b - u.a + 1); apply(l.join('\n').replace(/\n{3,}/g, '\n\n')); }]
    ];
    return items;
  }

  const openMenu = (u) => { const r = grip.getBoundingClientRect(); popup(r.left, r.bottom + 4, blockItems(u)); };

  host.addEventListener('contextmenu', (e) => {
    if (e.shiftKey) return;
    e.preventDefault();
    const items = [], cell = e.target.closest('th, td'), link = e.target.closest('[data-wikilink], [data-href]');
    const { from, to } = v.state.selection.main, selected = v.state.sliceDoc(from, to);
    const paste = () => navigator.clipboard.readText()
      .then((text) => { checkpoint(); v.dispatch(v.state.replaceSelection(text)); v.focus(); })
      .catch(() => popup(e.clientX, e.clientY, [['Браузер не дал доступ к буферу. Нажмите Ctrl+V', () => v.focus()]]));
    if (link) items.push(['Открыть ссылку', () => link.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))], null);
    if (cell) {
      const press = (label) => () => { cell.focus(); [...cell.closest('.lp-block').querySelectorAll('.lp-add')].find((b) => b.textContent === label)?.click(); };
      items.push(['Копировать ячейку', () => copy(cell.textContent)], null,
        ...['+ строка', '+ столбец', '− строка', '− столбец'].map((label) => [
          { '+ строка': 'Добавить строку', '+ столбец': 'Добавить столбец', '− строка': 'Удалить строку', '− столбец': 'Удалить столбец' }[label], press(label)]), null);
    } else {
      if (selected) items.push(
        ['Вырезать', () => { copy(selected); checkpoint(); v.dispatch({ changes: { from, to } }); v.focus(); }],
        ['Копировать', () => copy(selected)], ['Вставить', paste], null,
        ...[['Жирный', '**'], ['Курсив', '*'], ['Зачеркнуть', '~~'], ['Маркер', '==']].map(([n, m]) => [n, () => toggleWrap(v, m, m)]), null);
      else items.push(['Вставить', paste], null);
    }
    const u = units(lines()).filter((x) => { const r = rect(x); return e.clientY >= r.top && e.clientY < r.bottom; }).pop();
    if (u) { cur = u; items.push(...blockItems(u)); }
    while (items[items.length - 1] === null) items.pop();
    popup(e.clientX, e.clientY, items);
  });

  host.addEventListener('mousedown', (e) => { if (e.button === 2 && !e.shiftKey) { e.preventDefault(); e.stopPropagation(); } }, true);
  grip.onclick = (e) => { if (e.detail === 0 && cur) openMenu(cur); }; // клавиатура
  grip.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || !cur) return;
    e.preventDefault();
    const src = cur, all = units(lines()), pane = host.closest('#liveDocPane');
    const origin = { left: v.contentDOM.getBoundingClientRect().left + 44, top: rect(src).top };
    let ghost, line, drop = null;
    const move = (ev) => {
      if (!ghost) {
        if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 4) return;
        dragging = true; closeMenu();
        ghost = el('div', 'lp-ghost cm-editor', document.body);
        line = el('div', 'lp-dropline', document.body);
        const r = rect(src);
        for (const node of v.contentDOM.children) {
          const n = node.getBoundingClientRect();
          if (n.top >= r.top - 2 && n.bottom <= r.bottom + 2) ghost.append(node.cloneNode(true));
        }
        hover.classList.add('moving');
        document.body.classList.add('lp-dragging');
      }
      const p = pane.getBoundingClientRect();
      if (ev.clientY < p.top + 40) pane.scrollTop -= 14; else if (ev.clientY > p.bottom - 40) pane.scrollTop += 14;
      ghost.style.left = `${ev.clientX + 12}px`; ghost.style.top = `${ev.clientY - 10}px`;
      drop = null;
      for (const u of all) {
        if (u.a >= src.a && u.a <= src.b) continue;
        const r = rect(u), before = ev.clientY < (r.top + r.bottom) / 2;
        // у пункта с вложенными «после» ставит первым внутрь, поэтому целимся в его первую строку
        drop = { at: before ? u.a : u.b + 1, y: before ? r.top : r.bottom, u, before };
        if (ev.clientY < r.bottom) break;
      }
      if (ev.clientX < p.left || ev.clientX > p.right) drop = null;
      line.hidden = !drop;
      if (!drop) return;
      const text = lines(), item = src.type === 'list' && drop.u.type === 'list';
      // потяните вправо, чтобы вложить пункт в предыдущий
      drop.indent = src.type === 'list' ? (item ? depth(text[drop.u.a]) + (!drop.before && ev.clientX - e.clientX > 30 ? 2 : 0) : 0) : undefined;
      const left = origin.left + (drop.indent || 0) * 9;
      Object.assign(line.style, { left: `${left}px`, top: `${drop.y - 1}px`, width: `${v.contentDOM.getBoundingClientRect().right - left}px` });
    };
    const end = (ok) => {
      removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', cancel); removeEventListener('keydown', key, true);
      if (!ghost) return;
      dragging = false;
      line.remove(); hover.classList.remove('moving'); document.body.classList.remove('lp-dragging');
      if (!ok || !drop) return flyBack(ghost, origin);
      ghost.remove();
      apply(moveLines(lines(), src, drop.at, drop.indent));
    };
    const up = () => { const clicked = !ghost; end(true); if (clicked) openMenu(src); };
    const cancel = () => end(false);
    const key = (ev) => { if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); end(false); } };
    addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', cancel); addEventListener('keydown', key, true);
  });
}
