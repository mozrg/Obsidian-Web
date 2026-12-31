// Операции с папками и панель недавних заметок
import { api } from './api.js';

export async function renameFolder(app, path) {
  const name = prompt('Новое имя папки', path.split('/').pop())?.trim().replace(/\//g, '-');
  if (!name) return;
  const next = [...path.split('/').slice(0, -1), name].join('/');
  const inside = app.notes().filter((n) => n.folder === path || n.folder?.startsWith(`${path}/`));
  try {
    for (const n of inside) {
      n.folder = next + n.folder.slice(path.length);
      await api.updateNote({ id: n.id, folder: n.folder, actionType: 'moved', logActivity: false });
    }
  } catch (err) { app.toast(err.message || 'Не удалось переименовать папку'); }
  app.refresh();
}

export function deleteFolder(app, path) {
  const inside = app.notes().filter((n) => n.folder === path || n.folder?.startsWith(`${path}/`));
  app.confirm('Удалить папку?', `«${path}» и заметки внутри (${inside.length}) будут удалены без возможности отмены.`, async () => {
    try {
      for (const n of inside) { await api.deleteNote(n.id); app.forget(n.id); }
    } catch (err) { app.toast(err.message || 'Не удалось удалить папку'); }
    app.refresh();
  });
}

let recent = [];
try { recent = JSON.parse(localStorage.getItem('recentNotes')) || []; } catch { /* начинаем с пустого */ }

export function renderRecent(pane, notes, activeId, open) {
  let bar = pane.querySelector(':scope > .recent');
  if (!bar) {
    bar = document.createElement('div');
    bar.className = 'recent';
    for (const type of ['mousedown', 'click']) bar.addEventListener(type, (e) => e.stopPropagation());
    pane.prepend(bar);
  }
  // порядок вкладок не прыгает при переключении
  if (activeId && !recent.includes(activeId)) recent = [...recent, activeId].slice(-5);
  recent = recent.filter((id) => notes.some((n) => n.id === id));
  try { localStorage.setItem('recentNotes', JSON.stringify(recent)); } catch { /* не критично */ }
  const key = JSON.stringify(recent.map((id) => [id, notes.find((n) => n.id === id).title, id === activeId]));
  if (bar.dataset.key === key) return;
  bar.dataset.key = key;
  bar.replaceChildren(...recent.map((id) => {
    const tab = document.createElement('button');
    tab.type = 'button'; tab.className = id === activeId ? 'on' : '';
    tab.textContent = notes.find((n) => n.id === id).title;
    tab.onclick = () => open(id);
    return tab;
  }));
}
