// Обновляет только то, что изменилось, чтобы элементы под курсором не пересоздавались и не мигали
const keyOf = (n) => n.dataset?.noteId || n.dataset?.folderPath || '';
const KEEP = new Set(['data-tip', 'aria-describedby', 'aria-label']);

function patch(from, to) {
  const next = [...to.childNodes];
  next.forEach((b, i) => {
    const a = from.childNodes[i];
    if (!a) return from.append(b);
    if (a.nodeName !== b.nodeName || keyOf(a) !== keyOf(b)) return a.replaceWith(b);
    if (a.nodeType !== 1) { if (a.nodeValue !== b.nodeValue) a.nodeValue = b.nodeValue; return; }
    for (const { name, value } of [...b.attributes]) {
      if (name === 'title' && a.dataset.tip === value) continue;
      if (a.getAttribute(name) !== value) a.setAttribute(name, value);
    }
    for (const { name } of [...a.attributes]) if (!b.hasAttribute(name) && !KEEP.has(name)) a.removeAttribute(name);
    patch(a, b);
  });
  while (from.childNodes.length > next.length) from.lastChild.remove();
}

export function makeLive(...nodes) {
  for (const node of nodes) if (node) Object.defineProperty(node, 'liveHTML', { set(html) {
    const t = document.createElement('template');
    t.innerHTML = html;
    patch(node, t.content);
  } });
}
