// Картинки, поиск (Ctrl+F / Ctrl+H) и сворачивание разделов
import { EditorView, EditorState, keymap, search, searchKeymap, openSearchPanel, foldGutter, foldKeymap } from './vendor/cm.js';

const LIMIT = 300000; // картинка хранится внутри заметки, поэтому сжимаем

async function addImage(v, file, pos) {
  const bmp = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  let width = Math.min(1200, bmp.width), url;
  do {
    canvas.width = width; canvas.height = Math.round((bmp.height * width) / bmp.width);
    canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
    url = canvas.toDataURL('image/webp', 0.75);
    width = Math.round(width * 0.7);
  } while (url.length > LIMIT && width > 100);
  const insert = `\n![${file.name.replace(/[\][()]/g, '')}](${url})\n`;
  const at = Math.min(pos, v.state.doc.length);
  v.dispatch({ changes: { from: at, insert }, selection: { anchor: at + insert.length }, userEvent: 'input.paste' });
}

const take = (e, v, files, pos) => {
  const images = [...(files || [])].filter((f) => f.type.startsWith('image/'));
  if (!images.length) return false;
  e.preventDefault();
  images.reduce((p, f) => p.then(() => addImage(v, f, pos ?? v.state.selection.main.head)), Promise.resolve()).catch(() => alert('Не удалось вставить картинку'));
  return true;
};

export const extras = [
  EditorView.domEventHandlers({
    paste: (e, v) => take(e, v, e.clipboardData.files),
    drop: (e, v) => take(e, v, e.dataTransfer.files, v.posAtCoords({ x: e.clientX, y: e.clientY }, false))
  }),
  search({ top: true }),
  foldGutter({ openText: '▾', closedText: '▸' }),
  keymap.of([{ key: 'Mod-h', run: openSearchPanel }, ...searchKeymap, ...foldKeymap]),
  EditorState.phrases.of({ Find: 'Найти', Replace: 'Заменить на', next: 'дальше', previous: 'назад', all: 'все', 'match case': 'регистр', regexp: 'регэксп', 'by word': 'слово целиком', replace: 'заменить', 'replace all': 'заменить все', close: 'закрыть' })
];
