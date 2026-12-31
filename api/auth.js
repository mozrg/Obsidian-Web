import {
  USER_COLORS,
  clearSessionCookie,
  createSessionToken,
  getSessionFromRequest,
  readJsonBody,
  sendJson,
  setSessionCookie,
  verifyPassword
} from './_lib/auth.js';
import { getStorageMode, recordActivity, removePresence, updatePresence } from './_lib/store.js';

export default async function handler(req, res) {
  if (req.method === 'GET') {
    const session = getSessionFromRequest(req);
    return sendJson(res, 200, {
      authenticated: Boolean(session),
      user: session,
      colors: USER_COLORS,
      storageMode: getStorageMode()
    });
  }

  if (req.method === 'POST') {
    const body = await readJsonBody(req);
    const { password, name, color } = body || {};

    if (!verifyPassword(password)) {
      return sendJson(res, 401, {
        error: 'Неверный код доступа. Проверьте пароль и попробуйте снова.'
      });
    }

    const existing = getSessionFromRequest(req);
    const { token, session } = createSessionToken({
      uid: existing?.uid,
      name,
      color
    });
    setSessionCookie(req, res, token);

    await updatePresence(session, { noteId: null, noteTitle: '', isTyping: false });
    await recordActivity(session, 'joined', { detail: 'Подключился к хранилищу' });

    return sendJson(res, 200, {
      authenticated: true,
      user: session,
      storageMode: getStorageMode()
    });
  }

  if (req.method === 'PATCH') {
    const existing = getSessionFromRequest(req);
    if (!existing) return sendJson(res, 401, { error: 'Не авторизован' });

    const body = await readJsonBody(req);
    const { token, session } = createSessionToken({
      uid: existing.uid,
      name: body.name ?? existing.name,
      color: body.color ?? existing.color
    });
    setSessionCookie(req, res, token);
    await updatePresence(session, {});
    return sendJson(res, 200, { user: session });
  }

  if (req.method === 'DELETE') {
    const existing = getSessionFromRequest(req);
    if (existing) {
      await removePresence(existing.uid);
    }
    clearSessionCookie(req, res);
    return sendJson(res, 200, { authenticated: false });
  }

  return sendJson(res, 405, { error: 'Method not allowed' });
}
