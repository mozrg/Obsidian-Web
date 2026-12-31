import crypto from 'node:crypto';
import { readJsonBody, requireAuth, sendJson } from './_lib/auth.js';
import {
  getVaultData,
  recordActivity,
  saveVaultData,
  updatePresence
} from './_lib/store.js';

export default async function handler(req, res) {
  const session = requireAuth(req, res);
  if (!session) return;

  try {
    const body = await readJsonBody(req);

    // CREATE NOTE
    if (req.method === 'POST') {
      const vault = await getVaultData();
      const rawTitle = typeof body.title === 'string' && body.title.trim()
        ? body.title.trim().slice(0, 120)
        : 'Новая заметка';
      const folder = typeof body.folder === 'string'
        ? body.folder.trim().replace(/^\/+|\/+$/g, '').slice(0, 120)
        : 'Spirebound';

      let title = rawTitle;
      let counter = 1;
      while (vault.notes.some((n) => n.title.toLowerCase() === title.toLowerCase())) {
        title = `${rawTitle} ${counter++}`;
      }

      const now = Date.now();
      const note = {
        id: `note_${now}_${crypto.randomBytes(3).toString('hex')}`,
        title,
        folder,
        content: typeof body.content === 'string' ? body.content : `# ${title}\n\n`,
        updatedAt: now,
        updatedBy: session.name,
        updatedByColor: session.color,
        revision: 1
      };

      vault.notes.unshift(note);
      await saveVaultData(vault);
      const activity = await recordActivity(session, 'created', {
        noteId: note.id,
        noteTitle: note.title,
        detail: folder ? `в папке ${folder}` : 'в корне хранилища'
      });
      const onlineUsers = await updatePresence(session, {
        noteId: note.id,
        noteTitle: note.title,
        isTyping: false
      });

      return sendJson(res, 201, {
        note,
        version: vault.version,
        activity,
        onlineUsers
      });
    }

    // UPDATE NOTE
    if (req.method === 'PUT') {
      const { id, title, folder, content, actionType } = body || {};
      if (!id) return sendJson(res, 400, { error: 'Не указан id заметки' });

      const vault = await getVaultData();
      const idx = vault.notes.findIndex((n) => n.id === id);
      if (idx === -1) return sendJson(res, 404, { error: 'Заметка не найдена' });

      const existing = vault.notes[idx];
      const nextTitle =
        typeof title === 'string' ? title.trim().slice(0, 120) || 'Без названия' : existing.title;
      const nextFolder =
        typeof folder === 'string'
          ? folder.trim().replace(/^\/+|\/+$/g, '').slice(0, 120)
          : existing.folder || '';
      const nextContent = typeof content === 'string' ? content : existing.content;

      const titleChanged = nextTitle !== existing.title;
      const updated = {
        ...existing,
        title: nextTitle,
        folder: nextFolder,
        content: nextContent,
        updatedAt: Date.now(),
        updatedBy: session.name,
        updatedByColor: session.color,
        revision: (existing.revision || 1) + 1
      };

      vault.notes[idx] = updated;
      await saveVaultData(vault);

      const logAction =
        actionType === 'toggled_task'
          ? 'toggled_task'
          : titleChanged && nextContent === existing.content
            ? 'renamed'
            : 'edited';

      const activity = await recordActivity(session, logAction, {
        noteId: updated.id,
        noteTitle: updated.title,
        detail: titleChanged ? `← ${existing.title}` : ''
      });

      return sendJson(res, 200, {
        note: updated,
        version: vault.version,
        activity
      });
    }

    // DELETE NOTE
    if (req.method === 'DELETE') {
      const urlObj = new URL(req.url, 'http://localhost');
      const id = body?.id || urlObj.searchParams.get('id');
      if (!id) return sendJson(res, 400, { error: 'Не указан id заметки' });

      const vault = await getVaultData();
      const target = vault.notes.find((n) => n.id === id);
      if (!target) return sendJson(res, 404, { error: 'Заметка не найдена' });
      if (vault.notes.length <= 1) {
        return sendJson(res, 400, { error: 'Нельзя удалить последнюю заметку в хранилище' });
      }

      vault.notes = vault.notes.filter((n) => n.id !== id);
      await saveVaultData(vault);

      const activity = await recordActivity(session, 'deleted', {
        noteId: null,
        noteTitle: target.title
      });

      return sendJson(res, 200, {
        deletedId: id,
        version: vault.version,
        activity
      });
    }

    return sendJson(res, 405, { error: 'Method not allowed' });
  } catch (err) {
    console.error('/api/notes error:', err);
    return sendJson(res, 500, { error: 'Ошибка сервера при изменении заметки' });
  }
}
