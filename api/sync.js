import { readJsonBody, requireAuth, sendJson } from './_lib/auth.js';
import {
  getActivityList,
  getStorageMode,
  getVaultData,
  updatePresence
} from './_lib/store.js';

export default async function handler(req, res) {
  const session = requireAuth(req, res);
  if (!session) return;

  if (req.method !== 'POST' && req.method !== 'GET') {
    return sendJson(res, 405, { error: 'Method not allowed' });
  }

  try {
    const body = req.method === 'POST' ? await readJsonBody(req) : {};
    const clientVersion = Number(body.clientVersion ?? 0);

    const [onlineUsers, vault, activity] = await Promise.all([
      updatePresence(session, {
        noteId: body.noteId ?? null,
        noteTitle: body.noteTitle ?? '',
        isTyping: Boolean(body.isTyping),
        cursorLine: Number(body.cursorLine ?? 1)
      }),
      getVaultData(),
      getActivityList()
    ]);

    const changed = vault.version !== clientVersion;
    return sendJson(res, 200, {
      version: vault.version,
      changed,
      notes: changed ? vault.notes : undefined,
      onlineUsers,
      activity,
      storageMode: getStorageMode(),
      serverTime: Date.now()
    });
  } catch (err) {
    console.error('/api/sync error:', err);
    return sendJson(res, 500, { error: 'Ошибка синхронизации' });
  }
}
