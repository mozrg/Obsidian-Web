import { readJsonBody, requireAuth, sendJson } from './_lib/auth.js';
import {
  getActivityList,
  getOnlineUsers,
  getStorageMode,
  getVaultData,
  hydrateEphemeralStore,
  importVaultNotes,
  reorganizeVaultInStore,
  resetVaultToSeed
} from './_lib/store.js';

export default async function handler(req, res) {
  const session = requireAuth(req, res);
  if (!session) return;

  try {
    if (req.method === 'GET') {
      const [vault, onlineUsers, activity] = await Promise.all([
        getVaultData(),
        getOnlineUsers(),
        getActivityList()
      ]);
      return sendJson(res, 200, {
        vaultName: 'Spirebound',
        version: vault.version,
        resetEpoch: vault.resetEpoch,
        notes: vault.notes,
        onlineUsers,
        activity,
        storageMode: getStorageMode(),
        user: session
      });
    }

    if (req.method === 'POST') {
      const body = await readJsonBody(req);
      if (body.action === 'reset') {
        const { vault, activity } = await resetVaultToSeed(session);
        return sendJson(res, 200, {
          version: vault.version,
          resetEpoch: vault.resetEpoch,
          notes: vault.notes,
          activity,
          storageMode: getStorageMode()
        });
      }

      if (body.action === 'import' && Array.isArray(body.notes) && body.notes.length > 0) {
        const { vault, activity } = await importVaultNotes(session, body.notes);
        return sendJson(res, 200, {
          version: vault.version,
          resetEpoch: vault.resetEpoch,
          notes: vault.notes,
          activity,
          storageMode: getStorageMode()
        });
      }

      if (body.action === 'reorganize' && Array.isArray(body.updates)) {
        const { vault, activity, updatedCount } = await reorganizeVaultInStore(session, {
          updates: body.updates,
          noteId: body.noteId || null,
          noteTitle: body.noteTitle || '',
          detail: body.detail || ''
        });
        return sendJson(res, 200, {
          version: vault.version,
          resetEpoch: vault.resetEpoch,
          notes: vault.notes,
          activity,
          updatedCount,
          storageMode: getStorageMode()
        });
      }

      // Self-heal cold serverless instances when running without Redis
      if (body.action === 'hydrate' && Array.isArray(body.notes) && body.notes.length > 0) {
        const vault = await hydrateEphemeralStore(
          body.notes,
          Number(body.version || 1),
          Number(body.resetEpoch || 1)
        );
        return sendJson(res, 200, {
          version: vault.version,
          resetEpoch: vault.resetEpoch,
          storageMode: getStorageMode()
        });
      }

      return sendJson(res, 400, { error: 'Некорректное действие для хранилища' });
    }

    return sendJson(res, 405, { error: 'Method not allowed' });
  } catch (err) {
    console.error('/api/vault error:', err);
    return sendJson(res, 500, { error: 'Ошибка сервера при работе с хранилищем' });
  }
}
