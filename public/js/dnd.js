// Общие эффекты перетаскивания
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

// Отмена: «призрак» улетает обратно, как значок в Windows
export function flyBack(ghost, rect) {
  if (!rect || calm()) return ghost.remove();
  ghost.animate([{ left: ghost.style.left, top: ghost.style.top }, { left: `${rect.left}px`, top: `${rect.top}px`, opacity: 0.2 }],
    { duration: 220, easing: 'cubic-bezier(.2,.8,.2,1)' }).onfinish = () => ghost.remove();
}

// Соседние элементы плавно разъезжаются на новые места
export function flip(root, render) {
  const key = (n) => n.dataset.noteId || n.dataset.folderPath;
  const all = () => [...root.querySelectorAll('.tree-note-row[data-note-id], .tree-folder-btn[data-folder-path]')];
  const before = new Map(all().map((n) => [key(n), n.getBoundingClientRect().top]));
  render();
  if (calm()) return;
  for (const n of all()) {
    const dy = before.get(key(n)) - n.getBoundingClientRect().top;
    if (dy) n.animate([{ transform: `translateY(${dy}px)` }, { transform: 'none' }], { duration: 200, easing: 'ease-out' });
  }
}
