import { readJsonBody, requireAuth, sendJson } from './_lib/auth.js';
import {
  createNoteInStore,
  deleteNoteInStore,
  updateNoteInStore,
  updatePresence
} from './_lib/store.js';

export default async function handler(req, res) {
  const session = requireAuth(req, res);
  if (!session) return;

  try {
    const body = await readJsonBody(req);

    if (req.method === 'POST') {
      const { note, version, resetEpoch, activity } = await createNoteInStore(session, body || {});
      const onlineUsers = await updatePresence(session, {
        noteId: note.id,
        noteTitle: note.title,
        isTyping: false
      });
      return sendJson(res, 201, {
        note,
        version,
        resetEpoch,
        activity,
        onlineUsers
      });
    }

    if (req.method === 'PUT') {
      const { note, version, resetEpoch, activity } = await updateNoteInStore(session, body || {});
      return sendJson(res, 200, {
        note,
        version,
        resetEpoch,
        activity
      });
    }

    if (req.method === 'DELETE') {
      const urlObj = new URL(req.url, 'http://localhost');
      const id = body?.id || urlObj.searchParams.get('id');
      const { deletedId, version, resetEpoch, activity } = await deleteNoteInStore(session, id);
      return sendJson(res, 200, {
        deletedId,
        version,
        resetEpoch,
        activity
      });
    }

    return sendJson(res, 405, { error: 'Method not allowed' });
  } catch (err) {
    const status = err.status || 500;
    if (status >= 500) console.error('/api/notes error:', err);
    return sendJson(res, status, { error: err.message || 'Ошибка сервера при изменении заметки' });
  }
}
