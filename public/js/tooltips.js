// Мгновенные подсказки вместо системных title, в стиле приложения
const tip = document.createElement('div');
tip.className = 'tip'; tip.id = 'appTip'; tip.setAttribute('role', 'tooltip');
let target = null;

// Что делает кнопка и как вызвать то же с клавиатуры: [селектор, название, пояснение, клавиши]
const HINTS = [
  ['[data-wrap-before="**"]', 'Жирный', 'Повторное нажатие снимает', 'Ctrl+B'],
  ['[data-wrap-before="*"]', 'Курсив', 'Повторное нажатие снимает', 'Ctrl+I'],
  ['[data-wrap-before="=="]', 'Маркер', 'Подсветить важное', 'Ctrl+Shift+H'],
  ['[data-wrap-before="`"]', 'Код', 'Моноширинный фрагмент', 'Ctrl+Shift+C'],
  ['[data-wrap-before="[["]', 'Ссылка на заметку', 'Или наберите [[ и выберите из списка', 'Ctrl+L'],
  ['[data-prefix="## "]', 'Заголовок 2', 'Раздел заметки. Или / в начале строки'],
  ['[data-prefix="### "]', 'Заголовок 3', 'Подраздел'],
  ['[data-prefix="- "]', 'Маркированный список', 'Tab вкладывает пункт, Shift+Tab поднимает'],
  ['[data-prefix="1. "]', 'Нумерованный список', 'Пункты по порядку'],
  ['[data-prefix="> "]', 'Цитата', 'Выделить чужие слова'],
  ['[data-prefix="- [ ] "]', 'Задача', 'Пункт с галочкой', 'Ctrl+Enter'],
  ['[data-prefix="> [!tip] "]', 'Callout', 'Цветной блок с советом'],
  ['.cm-content [data-wikilink]', '', 'Клик открывает заметку'],
  ['.cm-content [data-tag]', '', 'Клик показывает заметки с этим тегом'],
  ['.cm-content [data-href]', '', 'Клик открывает сайт в новой вкладке']
];
const SELECTOR = ['[title]', '[data-tip]', ...HINTS.map((h) => h[0])].join(',');

function hide() {
  target?.removeAttribute('aria-describedby');
  target = null;
  tip.remove();
}

function show(node) {
  if (node === target) return;
  hide();
  if (node.title) { // забираем title, чтобы не всплывала системная подсказка
    node.dataset.tip = node.title;
    if (!node.textContent.trim() && !node.hasAttribute('aria-label')) node.setAttribute('aria-label', node.title);
    node.removeAttribute('title');
  }
  const hint = HINTS.find((h) => node.matches(h[0]));
  const name = hint ? hint[1] || node.dataset.wikilink || node.dataset.tag || node.dataset.href : node.dataset.tip;
  if (!name) return;
  const head = document.createElement('b');
  head.textContent = name;
  tip.replaceChildren(head);
  if (hint?.[3]) { const k = document.createElement('kbd'); k.textContent = hint[3]; tip.append(k); }
  if (hint?.[2]) { const s = document.createElement('small'); s.textContent = hint[2]; tip.append(s); }
  target = node;
  node.setAttribute('aria-describedby', 'appTip');
  document.body.append(tip);
  const r = node.getBoundingClientRect(), w = tip.offsetWidth, h = tip.offsetHeight;
  tip.style.left = `${Math.max(8, Math.min(r.left + r.width / 2 - w / 2, innerWidth - w - 8))}px`;
  tip.style.top = `${r.bottom + h + 8 > innerHeight ? r.top - h - 8 : r.bottom + 8}px`;
}

const onEnter = (e) => {
  if (e.pointerType === 'touch') return;
  const node = e.target.closest?.(SELECTOR);
  node ? show(node) : hide();
};
document.addEventListener('pointerover', onEnter);
document.addEventListener('focusin', (e) => { if (e.target.matches(':focus-visible')) onEnter(e); });
for (const type of ['focusout', 'pointerdown', 'keydown', 'scroll']) document.addEventListener(type, hide, true);
document.documentElement.addEventListener('pointerleave', hide);
