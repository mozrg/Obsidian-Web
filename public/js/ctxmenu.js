// Меню по правой кнопке мыши. Shift + правая кнопка открывает обычное меню браузера.
let menu = null;

export function closeMenu() {
  menu?.remove(); menu = null;
  removeEventListener('pointerdown', outside, true);
  removeEventListener('keydown', keys, true);
}
const outside = (e) => { if (!menu?.contains(e.target)) closeMenu(); };
function keys(e) {
  const list = [...menu.querySelectorAll('button')], i = list.indexOf(document.activeElement);
  if (e.key === 'ArrowDown') list[(i + 1) % list.length].focus();
  else if (e.key === 'ArrowUp') list[(i <= 0 ? list.length : i) - 1].focus();
  else if (e.key === 'Escape') closeMenu();
  else return;
  e.preventDefault(); e.stopPropagation();
}

// items: [название, действие]; null — разделитель
export function popup(x, y, items) {
  closeMenu();
  menu = document.createElement('div');
  menu.className = 'lp-menu lp-ctx';
  menu.oncontextmenu = (e) => e.preventDefault();
  for (const item of items) {
    if (!item) { menu.append(document.createElement('hr')); continue; }
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = item[0];
    if (item[0] === 'Удалить') b.className = 'danger';
    b.onmousedown = (e) => e.preventDefault();
    b.onclick = () => { closeMenu(); item[1](); };
    menu.append(b);
  }
  document.body.append(menu);
  menu.style.left = `${Math.max(8, Math.min(x, innerWidth - menu.offsetWidth - 8))}px`;
  menu.style.top = `${Math.max(8, Math.min(y, innerHeight - menu.offsetHeight - 8))}px`;
  addEventListener('pointerdown', outside, true);
  addEventListener('keydown', keys, true);
}

export const copy = (text, fail) => navigator.clipboard.writeText(text).catch(() => fail?.('Не удалось скопировать'));

// Меню для списка заметок и папок
export function treeMenu(tree, app) {
  tree.addEventListener('contextmenu', (e) => {
    if (e.shiftKey) return;
    const row = e.target.closest('.tree-note-row[data-note-id]'), folder = e.target.closest('[data-folder-path]');
    e.preventDefault();
    const create = (path) => app.create(path);
    let items;
    if (row) {
      const note = app.find(row.dataset.noteId);
      if (!note) return;
      items = [
        ['Открыть', () => app.open(note.id)],
        ['Переименовать', () => app.rename(note.id)],
        ['Дублировать', () => app.duplicate(note)],
        ['Копировать [[ссылку]]', () => copy(`[[${note.title}]]`, app.toast)],
        null,
        ['Новая заметка рядом', () => create(note.folder || '')],
        null,
        ['Удалить', () => app.remove(note.id)]
      ];
    } else if (folder) {
      items = [['Свернуть или развернуть', () => folder.click()], ['Новая заметка в папке', () => create(folder.dataset.folderPath)], null, ['Переименовать', () => app.renameFolder(folder.dataset.folderPath)], ['Удалить', () => app.deleteFolder(folder.dataset.folderPath)]];
    } else items = [['Новая заметка', () => create('')]];
    popup(e.clientX, e.clientY, items);
  });
}
