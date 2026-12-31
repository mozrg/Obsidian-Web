import { readJsonBody, requireAuth, sendJson } from './_lib/auth.js';
import {
  getActivityList,
  getStorageMode,
  getVaultData,
  getVaultMeta,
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
    const clientEpoch = Number(body.clientEpoch ?? 1);
    const storageMode = getStorageMode();

    const [onlineUsers, meta, activity] = await Promise.all([
      updatePresence(session, {
        noteId: body.noteId ?? null,
        noteTitle: body.noteTitle ?? '',
        isTyping: Boolean(body.isTyping),
        cursorLine: Number(body.cursorLine ?? 1)
      }),
      getVaultMeta(),
      getActivityList()
    ]);

    // CRITICAL: Only push server notes to client if server is STRICTLY NEWER!
    // Never revert a client with a stale cold-instance seed snapshot!
    const serverIsNewer =
      meta.resetEpoch > clientEpoch ||
      (meta.resetEpoch === clientEpoch && meta.version > clientVersion);

    const serverBehindEphemeral =
      storageMode === 'ephemeral-memory' &&
      (clientEpoch > meta.resetEpoch ||
        (clientEpoch === meta.resetEpoch && clientVersion > meta.version));

    let notes;
    let version = meta.version;
    let resetEpoch = meta.resetEpoch;

    if (serverIsNewer) {
      const fullVault = await getVaultData();
      notes = fullVault.notes;
      version = fullVault.version;
      resetEpoch = fullVault.resetEpoch;
    }

    return sendJson(res, 200, {
      version,
      resetEpoch,
      changed: serverIsNewer,
      needsHydration: serverBehindEphemeral,
      notes,
      onlineUsers,
      activity,
      storageMode,
      serverTime: Date.now()
    });
  } catch (err) {
    console.error('/api/sync error:', err);
    return sendJson(res, 500, { error: 'Ошибка синхронизации' });
  }
}
