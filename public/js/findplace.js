// Ищет строку, где написано то, на что ведёт ссылка
export function findPlace(notes, target, term) {
  const titled = notes.find((n) => (n.title || '').toLowerCase() === target.toLowerCase());
  const word = term.toLowerCase().trim();
  // запасной поиск по основе слова: «ртуть» найдёт и «ртути»
  for (const needle of [word, word.length > 4 ? word.slice(0, -1) : null]) {
    if (!needle) continue;
    let best = null;
    for (const note of titled ? [titled] : notes) {
      (note.content || '').split(/\r?\n/).forEach((raw, i) => {
        const text = raw.replace(/\[\[[^\]]*\]\]|data:image[^)]*/g, '').toLowerCase();
        if (!text.includes(needle)) return;
        // заголовок важнее определения жирным, оно важнее обычного упоминания
        const score = /^#{1,6}\s/.test(text) ? 4 : text.includes(`**${needle}`) ? 3 : /^\s*(\||[-*]\s)/.test(text) ? 2 : 1;
        if (!best || score > best.score) best = { note, line: i + 1, score };
      });
    }
    if (best) return best;
  }
  return titled ? { note: titled, line: 0 } : null;
}
