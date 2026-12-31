import { merge3 } from '../../public/js/merge.js';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { SEED_VAULT } from './seedData.js';

const PRESENCE_TTL_MS = 22_000;
const MAX_ACTIVITY_ITEMS = 50;

const REDIS_NOTES_HASH = 'spirebound:notes:v3';
const REDIS_VERSION_KEY = 'spirebound:version:v3';
const REDIS_EPOCH_KEY = 'spirebound:epoch:v3';
const REDIS_SEEDED_KEY = 'spirebound:seeded:v3';
const REDIS_PROMPTS_MIGRATION_KEY = 'spirebound:migration:prompts_folder_v1';
const REDIS_PRESENCE_KEY = 'spirebound:presence:v3';
const REDIS_ACTIVITY_KEY = 'spirebound:activity:v3';

const LOCAL_STATE_FILE = path.resolve(process.cwd(), '.local-vault-state.json');

function getRedisConfig() {
  // Support standard Upstash, Vercel KV, or custom-prefixed Vercel Storage env vars
  let url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || '';
  let token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || '';

  if (!url || !token) {
    for (const [k, v] of Object.entries(process.env)) {
      if (!v || k.includes('READ_ONLY')) continue;
      if (
        !url &&
        (k.endsWith('_REDIS_REST_URL') ||
          k.endsWith('_KV_REST_API_URL') ||
          k.endsWith('_REST_API_URL'))
      ) {
        url = v;
      }
      if (
        !token &&
        (k.endsWith('_REDIS_REST_TOKEN') ||
          k.endsWith('_KV_REST_API_TOKEN') ||
          k.endsWith('_REST_API_TOKEN'))
      ) {
        token = v;
      }
    }
  }

  if (url && token) {
    return { url: url.replace(/\/+$/, ''), token };
  }
  return null;
}

export function getStorageMode() {
  if (getRedisConfig()) return 'cloud-redis';
  if (process.env.VERCEL === '1') return 'ephemeral-memory';
  return 'local-file';
}

function buildSeedNotes() {
  return SEED_VAULT.notes.map((n, idx) => ({
    id: n.id,
    title: n.title,
    folder: n.folder || '',
    content: n.content,
    order: idx,
    updatedAt: n.updatedAt || Date.now(),
    updatedBy: n.updatedBy || 'Spirebound Vault',
    updatedByColor: '#a855f7',
    revision: 1
  }));
}

function findNearestHeading(lines, zeroBasedLine) {
  const limit = Math.min(Math.max(0, zeroBasedLine), lines.length - 1);
  for (let i = limit; i >= 0; i--) {
    const m = lines[i].match(/^#{1,3}\s+(.+)$/);
    if (m) return m[1].replace(/[*_`]/g, '').trim().slice(0, 70);
  }
  return '';
}

function computeEditDiff(oldText = '', newText = '') {
  const oldLines = String(oldText || '').replace(/\r\n/g, '\n').split('\n');
  const newLines = String(newText || '').replace(/\r\n/g, '\n').split('\n');

  let prefix = 0;
  const minLen = Math.min(oldLines.length, newLines.length);
  while (prefix < minLen && oldLines[prefix] === newLines[prefix]) {
    prefix++;
  }

  let oldEnd = oldLines.length - 1;
  let newEnd = newLines.length - 1;
  while (oldEnd >= prefix && newEnd >= prefix && oldLines[oldEnd] === newLines[newEnd]) {
    oldEnd--;
    newEnd--;
  }

  // If identical, fallback to line 1
  if (prefix === oldLines.length && prefix === newLines.length) {
    return null;
  }

  const removed = oldLines
    .slice(prefix, oldEnd + 1)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 4)
    .map((l) => l.slice(0, 140));

  const added = newLines
    .slice(prefix, newEnd + 1)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 4)
    .map((l) => l.slice(0, 140));

  const line = Math.min(prefix + 1, Math.max(1, newLines.length));
  const endLine = Math.max(line, Math.min(newEnd + 1, Math.max(1, newLines.length)));
  const heading = findNearestHeading(newLines, line - 1);

  return { line, endLine, heading, added, removed };
}

function sortNotesList(notes) {
  return [...notes].sort((a, b) => {
    const oa = Number.isFinite(a.order) ? a.order : 10_000;
    const ob = Number.isFinite(b.order) ? b.order : 10_000;
    if (oa !== ob) return oa - ob;
    return (b.updatedAt || 0) - (a.updatedAt || 0);
  });
}

// ============================================================================
// Upstash / Vercel KV REST helpers (zero npm dependencies)
// ============================================================================
async function redisCommand(command) {
  const cfg = getRedisConfig();
  const resp = await fetch(cfg.url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cfg.token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(command)
  });
  if (!resp.ok) {
    throw new Error(`Redis REST HTTP ${resp.status}`);
  }
  const data = await resp.json();
  if (data.error) throw new Error(data.error);
  return data.result;
}

async function redisPipeline(commands) {
  const cfg = getRedisConfig();
  const resp = await fetch(`${cfg.url}/pipeline`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cfg.token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(commands)
  });
  if (!resp.ok) {
    throw new Error(`Redis pipeline HTTP ${resp.status}`);
  }
  const results = await resp.json();
  return results.map((r) => {
    if (r.error) throw new Error(r.error);
    return r.result;
  });
}

function getAdditivePromptNotes() {
  return buildSeedNotes().filter((n) => n.folder === 'Промпты');
}

let redisBootstrapDone = false;

async function ensureRedisSeeded() {
  if (redisBootstrapDone) return;

  const [seeded, promptsMigrated] = await redisPipeline([
    ['GET', REDIS_SEEDED_KEY],
    ['GET', REDIS_PROMPTS_MIGRATION_KEY]
  ]);

  if (!seeded) {
    const seedNotes = buildSeedNotes();
    const hsetArgs = ['HSET', REDIS_NOTES_HASH];
    for (const note of seedNotes) {
      hsetArgs.push(note.id, JSON.stringify(note));
    }
    await redisPipeline([
      hsetArgs,
      ['SETNX', REDIS_VERSION_KEY, '1'],
      ['SETNX', REDIS_EPOCH_KEY, '1'],
      ['SET', REDIS_SEEDED_KEY, '1'],
      ['SET', REDIS_PROMPTS_MIGRATION_KEY, '1']
    ]);
    redisBootstrapDone = true;
    return;
  }

  // Safe one-time additive migration: adds folder "Промпты" via HSETNX
  // without EVER overwriting or touching any existing notes edited live!
  if (!promptsMigrated) {
    const promptNotes = getAdditivePromptNotes();
    if (promptNotes.length > 0) {
      const cmds = promptNotes.map((note) => [
        'HSETNX',
        REDIS_NOTES_HASH,
        note.id,
        JSON.stringify(note)
      ]);
      cmds.push(['INCR', REDIS_VERSION_KEY]);
      cmds.push(['SET', REDIS_PROMPTS_MIGRATION_KEY, '1']);
      await redisPipeline(cmds);

      const indexNote = promptNotes[0];
      await recordActivity(
        { uid: 'system_spirebound', name: 'Spirebound', color: '#ec4899' },
        'created',
        {
          noteId: indexNote.id,
          noteTitle: indexNote.title,
          detail: `добавлена папка «Промпты» (${promptNotes.length} заметок, 32 промпта)`,
          change: {
            line: 1,
            endLine: 1,
            heading: indexNote.title,
            added: ['Папка «Промпты»: 8 базовых персонажей + 24 подкласса'],
            removed: []
          }
        }
      ).catch(() => {});
    } else {
      await redisCommand(['SET', REDIS_PROMPTS_MIGRATION_KEY, '1']);
    }
  }

  redisBootstrapDone = true;
}

function parseRedisHash(rawArr) {
  const list = [];
  if (!Array.isArray(rawArr)) return list;
  for (let i = 0; i < rawArr.length; i += 2) {
    try {
      const parsed = JSON.parse(rawArr[i + 1]);
      if (parsed && parsed.id) list.push(parsed);
    } catch {
      // skip corrupt item
    }
  }
  return sortNotesList(list);
}

// ============================================================================
// Local file / Memory fallback store
// ============================================================================
let memoryStore = null;

function createFreshLocalStore() {
  return {
    version: 1,
    resetEpoch: 1,
    notes: buildSeedNotes(),
    migrations: { prompts_folder_v1: true },
    presence: {},
    activity: []
  };
}

function applyAdditiveLocalMigrations(store) {
  store.migrations = store.migrations || {};
  if (store.migrations.prompts_folder_v1) return false;

  const existingIds = new Set(store.notes.map((n) => n.id));
  const promptNotes = getAdditivePromptNotes();
  let addedCount = 0;
  for (const pn of promptNotes) {
    if (!existingIds.has(pn.id)) {
      store.notes.push(pn);
      addedCount++;
    }
  }
  store.migrations.prompts_folder_v1 = true;
  if (addedCount > 0) {
    store.version = (store.version || 1) + 1;
  }
  return true;
}

function loadLocalStore() {
  const mode = getStorageMode();
  if (mode === 'local-file') {
    try {
      if (fs.existsSync(LOCAL_STATE_FILE)) {
        const parsed = JSON.parse(fs.readFileSync(LOCAL_STATE_FILE, 'utf8'));
        if (parsed && Array.isArray(parsed.notes) && parsed.notes.length > 0) {
          parsed.version = Number(parsed.version || 1);
          parsed.resetEpoch = Number(parsed.resetEpoch || 1);
          parsed.presence = parsed.presence || {};
          parsed.activity = parsed.activity || [];
          if (applyAdditiveLocalMigrations(parsed)) {
            saveLocalStore(parsed);
          }
          return parsed;
        }
      }
    } catch (err) {
      console.error('Failed reading local vault file:', err);
    }
    const fresh = createFreshLocalStore();
    saveLocalStore(fresh);
    return fresh;
  }

  if (!memoryStore) {
    memoryStore = createFreshLocalStore();
  }
  return memoryStore;
}

function saveLocalStore(store) {
  const mode = getStorageMode();
  if (mode === 'local-file') {
    fs.writeFileSync(LOCAL_STATE_FILE, JSON.stringify(store, null, 2), 'utf8');
  } else {
    memoryStore = store;
  }
}

// ============================================================================
// Unified Store API (Atomic Per-Note Operations)
// ============================================================================
/**
 * Single-roundtrip fast sync: updates presence AND reads online users,
 * vault version/epoch, and activity feed in ONE Redis pipeline!
 */
export async function fastSyncSnapshot(session, presencePatch = {}) {
  const now = Date.now();
  const record = {
    uid: session.uid,
    name: session.name,
    color: session.color,
    noteId: presencePatch.noteId ?? null,
    noteTitle: typeof presencePatch.noteTitle === 'string' ? presencePatch.noteTitle.slice(0, 120) : '',
    isTyping: Boolean(presencePatch.isTyping),
    cursorLine: Number.isFinite(presencePatch.cursorLine)
      ? Math.max(1, Math.floor(presencePatch.cursorLine))
      : 1,
    lastSeen: now
  };

  if (getRedisConfig()) {
    await ensureRedisSeeded();
    const [, rawPresence, ver, epoch, rawActivity] = await redisPipeline([
      ['HSET', REDIS_PRESENCE_KEY, session.uid, JSON.stringify(record)],
      ['HGETALL', REDIS_PRESENCE_KEY],
      ['GET', REDIS_VERSION_KEY],
      ['GET', REDIS_EPOCH_KEY],
      ['GET', REDIS_ACTIVITY_KEY]
    ]);

    const active = [];
    const staleUids = [];
    if (Array.isArray(rawPresence)) {
      for (let i = 0; i < rawPresence.length; i += 2) {
        const uid = rawPresence[i];
        try {
          const parsed = JSON.parse(rawPresence[i + 1]);
          if (now - parsed.lastSeen <= PRESENCE_TTL_MS) active.push(parsed);
          else staleUids.push(uid);
        } catch {
          staleUids.push(uid);
        }
      }
    }
    if (staleUids.length > 0) {
      redisCommand(['HDEL', REDIS_PRESENCE_KEY, ...staleUids]).catch(() => {});
    }
    active.sort((a, b) => b.lastSeen - a.lastSeen);

    let activity = [];
    if (rawActivity) {
      try {
        const parsedAct = JSON.parse(rawActivity);
        if (Array.isArray(parsedAct)) activity = parsedAct;
      } catch {
        // ignore
      }
    }

    return {
      onlineUsers: active,
      meta: {
        version: Number(ver || 1),
        resetEpoch: Number(epoch || 1)
      },
      activity
    };
  }

  const store = loadLocalStore();
  store.presence[session.uid] = record;
  const active = [];
  for (const [uid, rec] of Object.entries(store.presence)) {
    if (now - rec.lastSeen <= PRESENCE_TTL_MS) active.push(rec);
    else delete store.presence[uid];
  }
  saveLocalStore(store);
  active.sort((a, b) => b.lastSeen - a.lastSeen);

  return {
    onlineUsers: active,
    meta: {
      version: store.version || 1,
      resetEpoch: store.resetEpoch || 1
    },
    activity: store.activity || []
  };
}

export async function getVaultMeta() {
  if (getRedisConfig()) {
    await ensureRedisSeeded();
    const [ver, epoch] = await redisPipeline([
      ['GET', REDIS_VERSION_KEY],
      ['GET', REDIS_EPOCH_KEY]
    ]);
    return {
      version: Number(ver || 1),
      resetEpoch: Number(epoch || 1)
    };
  }
  const store = loadLocalStore();
  return {
    version: store.version || 1,
    resetEpoch: store.resetEpoch || 1
  };
}

export async function getVaultData() {
  if (getRedisConfig()) {
    await ensureRedisSeeded();
    const [ver, epoch, rawHash] = await redisPipeline([
      ['GET', REDIS_VERSION_KEY],
      ['GET', REDIS_EPOCH_KEY],
      ['HGETALL', REDIS_NOTES_HASH]
    ]);
    const notes = parseRedisHash(rawHash);
    if (notes.length === 0) {
      const seeded = buildSeedNotes();
      const hsetArgs = ['HSET', REDIS_NOTES_HASH];
      for (const n of seeded) hsetArgs.push(n.id, JSON.stringify(n));
      await redisCommand(hsetArgs);
      return {
        version: Number(ver || 1),
        resetEpoch: Number(epoch || 1),
        notes: seeded
      };
    }
    return {
      version: Number(ver || 1),
      resetEpoch: Number(epoch || 1),
      notes
    };
  }

  const store = loadLocalStore();
  return {
    version: store.version || 1,
    resetEpoch: store.resetEpoch || 1,
    notes: sortNotesList(store.notes)
  };
}

export async function createNoteInStore(session, { title: rawTitle, folder: rawFolder, content }) {
  const vault = await getVaultData();
  const baseTitle =
    typeof rawTitle === 'string' && rawTitle.trim()
      ? rawTitle.trim().slice(0, 120)
      : 'Новая заметка';
  const folder =
    typeof rawFolder === 'string'
      ? rawFolder.trim().replace(/^\/+|\/+$/g, '').slice(0, 120)
      : 'Spirebound';

  let title = baseTitle;
  let counter = 1;
  while (vault.notes.some((n) => n.title.toLowerCase() === title.toLowerCase())) {
    title = `${baseTitle} ${counter++}`;
  }

  const now = Date.now();
  const minOrder = vault.notes.reduce((m, n) => Math.min(m, Number.isFinite(n.order) ? n.order : 0), 0);
  const note = {
    id: `note_${now}_${crypto.randomBytes(3).toString('hex')}`,
    title,
    folder,
    content: typeof content === 'string' ? content : `# ${title}\n\n`,
    order: minOrder - 1,
    updatedAt: now,
    updatedBy: session.name,
    updatedByColor: session.color,
    revision: 1
  };

  let version;
  let resetEpoch;

  if (getRedisConfig()) {
    const [, newVer, epoch] = await redisPipeline([
      ['HSET', REDIS_NOTES_HASH, note.id, JSON.stringify(note)],
      ['INCR', REDIS_VERSION_KEY],
      ['GET', REDIS_EPOCH_KEY]
    ]);
    version = Number(newVer);
    resetEpoch = Number(epoch || 1);
  } else {
    const store = loadLocalStore();
    store.notes.unshift(note);
    store.version = (store.version || 1) + 1;
    saveLocalStore(store);
    version = store.version;
    resetEpoch = store.resetEpoch || 1;
  }

  const firstLines = note.content
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 3)
    .map((l) => l.slice(0, 140));

  const activity = await recordActivity(session, 'created', {
    noteId: note.id,
    noteTitle: note.title,
    detail: folder ? `в папке ${folder}` : 'в корне хранилища',
    change: {
      line: 1,
      endLine: Math.max(1, firstLines.length),
      heading: note.title,
      added: firstLines,
      removed: []
    }
  });

  return { note, version, resetEpoch, activity };
}

export async function updateNoteInStore(
  session,
  { id, title, folder, content, actionType, logActivity = true, diffBaseContent = null, diffBaseTitle = null, baseContent: syncBase }
) {
  if (!id) throw Object.assign(new Error('Не указан id заметки'), { status: 400 });

  let existing = null;

  if (getRedisConfig()) {
    await ensureRedisSeeded();
    const raw = await redisCommand(['HGET', REDIS_NOTES_HASH, id]);
    if (raw) {
      existing = JSON.parse(raw);
    }
  } else {
    const store = loadLocalStore();
    existing = store.notes.find((n) => n.id === id) || null;
  }

  // Self-heal in ephemeral mode if a cold container receives an edit for a newly created note
  if (!existing) {
    if (getStorageMode() === 'ephemeral-memory' && typeof content === 'string') {
      existing = {
        id,
        title: typeof title === 'string' && title.trim() ? title.trim().slice(0, 120) : 'Новая заметка',
        folder: typeof folder === 'string' ? folder.trim().replace(/^\/+|\/+$/g, '').slice(0, 120) : 'Spirebound',
        content,
        order: -1,
        updatedAt: Date.now(),
        updatedBy: session.name,
        updatedByColor: session.color,
        revision: 0
      };
    } else {
      throw Object.assign(new Error('Заметка не найдена'), { status: 404 });
    }
  }

  const nextTitle =
    typeof title === 'string' ? title.trim().slice(0, 120) || 'Без названия' : existing.title;
  const nextFolder =
    typeof folder === 'string'
      ? folder.trim().replace(/^\/+|\/+$/g, '').slice(0, 120)
      : existing.folder || '';
  // если заметку успели изменить, объединяем правки, а не затираем чужие
  const nextContent = typeof content !== 'string' ? existing.content
    : typeof syncBase === 'string' ? merge3(syncBase, content, existing.content) : content;
  const baseTitle = typeof diffBaseTitle === 'string' ? diffBaseTitle : existing.title;
  const baseContent = typeof diffBaseContent === 'string' ? diffBaseContent : existing.content;
  const titleChanged = nextTitle !== baseTitle;
  const contentChanged = nextContent !== baseContent;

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

  let version;
  let resetEpoch;

  if (getRedisConfig()) {
    const [, newVer, epoch] = await redisPipeline([
      ['HSET', REDIS_NOTES_HASH, updated.id, JSON.stringify(updated)],
      ['INCR', REDIS_VERSION_KEY],
      ['GET', REDIS_EPOCH_KEY]
    ]);
    version = Number(newVer);
    resetEpoch = Number(epoch || 1);
  } else {
    const store = loadLocalStore();
    const idx = store.notes.findIndex((n) => n.id === updated.id);
    if (idx === -1) store.notes.unshift(updated);
    else store.notes[idx] = updated;
    store.version = (store.version || 1) + 1;
    saveLocalStore(store);
    version = store.version;
    resetEpoch = store.resetEpoch || 1;
  }

  // Only record into the Activity Feed when explicitly committed (e.g. "Готово", checkbox, drag, delete),
  // NEVER on silent mid-typing autosaves!
  let activity;
  if (logActivity && (contentChanged || titleChanged)) {
    const logAction =
      actionType === 'toggled_task'
        ? 'toggled_task'
        : titleChanged && !contentChanged
          ? 'renamed'
          : 'edited';

    let change = computeEditDiff(baseContent, nextContent);
    if (!change && titleChanged) {
      change = {
        line: 1,
        endLine: 1,
        heading: nextTitle,
        added: [nextTitle],
        removed: [baseTitle]
      };
    }

    activity = await recordActivity(session, logAction, {
      noteId: updated.id,
      noteTitle: updated.title,
      detail: titleChanged ? `← ${baseTitle}` : '',
      change
    });
  } else {
    activity = await getActivityList();
  }

  return { note: updated, version, resetEpoch, activity };
}

export async function deleteNoteInStore(session, id) {
  if (!id) throw Object.assign(new Error('Не указан id заметки'), { status: 400 });

  const vault = await getVaultData();
  const target = vault.notes.find((n) => n.id === id);
  if (!target) throw Object.assign(new Error('Заметка не найдена'), { status: 404 });
  if (vault.notes.length <= 1) {
    throw Object.assign(new Error('Нельзя удалить последнюю заметку в хранилище'), { status: 400 });
  }

  let version;
  let resetEpoch;

  if (getRedisConfig()) {
    const [, newVer, epoch] = await redisPipeline([
      ['HDEL', REDIS_NOTES_HASH, id],
      ['INCR', REDIS_VERSION_KEY],
      ['GET', REDIS_EPOCH_KEY]
    ]);
    version = Number(newVer);
    resetEpoch = Number(epoch || 1);
  } else {
    const store = loadLocalStore();
    store.notes = store.notes.filter((n) => n.id !== id);
    store.version = (store.version || 1) + 1;
    saveLocalStore(store);
    version = store.version;
    resetEpoch = store.resetEpoch || 1;
  }

  const deletedPreview = (target.content || '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 3)
    .map((l) => l.slice(0, 140));

  const activity = await recordActivity(session, 'deleted', {
    noteId: null,
    noteTitle: target.title,
    change: {
      line: 1,
      endLine: 1,
      heading: target.title,
      added: [],
      removed: deletedPreview
    }
  });

  return { deletedId: id, version, resetEpoch, activity };
}

export async function hydrateEphemeralStore(incomingNotes, incomingVersion, incomingEpoch) {
  if (getStorageMode() !== 'ephemeral-memory') {
    return getVaultData();
  }
  const store = loadLocalStore();
  if (
    Array.isArray(incomingNotes) &&
    incomingNotes.length > 0 &&
    (incomingEpoch > store.resetEpoch ||
      (incomingEpoch === store.resetEpoch && incomingVersion > store.version))
  ) {
    store.notes = incomingNotes.map((n, idx) => ({
      id: String(n.id || `note_${idx}`),
      title: String(n.title || 'Без названия').slice(0, 120),
      folder: String(n.folder || '').trim().replace(/^\/+|\/+$/g, '').slice(0, 120),
      content: String(n.content || ''),
      order: Number.isFinite(n.order) ? n.order : idx,
      updatedAt: Number.isFinite(n.updatedAt) ? n.updatedAt : Date.now(),
      updatedBy: String(n.updatedBy || 'Путник'),
      updatedByColor: String(n.updatedByColor || '#a855f7'),
      revision: Number.isFinite(n.revision) ? n.revision : 1
    }));
    store.version = Math.max(store.version + 1, Number(incomingVersion || 1));
    store.resetEpoch = Math.max(store.resetEpoch, Number(incomingEpoch || 1));
    saveLocalStore(store);
  }
  return {
    version: store.version,
    resetEpoch: store.resetEpoch,
    notes: sortNotesList(store.notes)
  };
}

export async function resetVaultToSeed(session) {
  const seeded = buildSeedNotes();
  let version;
  let resetEpoch;

  if (getRedisConfig()) {
    const hsetArgs = ['HSET', REDIS_NOTES_HASH];
    for (const n of seeded) hsetArgs.push(n.id, JSON.stringify(n));
    const [, , newVer, newEpoch] = await redisPipeline([
      ['DEL', REDIS_NOTES_HASH],
      hsetArgs,
      ['INCR', REDIS_VERSION_KEY],
      ['INCR', REDIS_EPOCH_KEY],
      ['SET', REDIS_SEEDED_KEY, '1']
    ]);
    version = Number(newVer);
    resetEpoch = Number(newEpoch);
  } else {
    const store = loadLocalStore();
    store.notes = seeded;
    store.version = (store.version || 1) + 1;
    store.resetEpoch = (store.resetEpoch || 1) + 1;
    saveLocalStore(store);
    version = store.version;
    resetEpoch = store.resetEpoch;
  }

  const activity = await recordActivity(session, 'reset', {
    detail: 'Восстановлена базовая версия Spirebound'
  });

  return { vault: { version, resetEpoch, notes: seeded }, activity };
}

export async function importVaultNotes(session, incomingNotes) {
  const cleaned = incomingNotes.map((n, i) => ({
    id:
      typeof n.id === 'string' && n.id.trim()
        ? n.id.trim()
        : `note_imp_${Date.now()}_${i}`,
    title:
      typeof n.title === 'string' && n.title.trim()
        ? n.title.trim().slice(0, 120)
        : 'Без названия',
    folder: typeof n.folder === 'string' ? n.folder.trim().replace(/^\/+|\/+$/g, '') : '',
    content: typeof n.content === 'string' ? n.content : '',
    order: i,
    updatedAt: Number.isFinite(n.updatedAt) ? n.updatedAt : Date.now(),
    updatedBy: session.name,
    updatedByColor: session.color,
    revision: Number.isFinite(n.revision) ? n.revision : 1
  }));

  let version;
  let resetEpoch;

  if (getRedisConfig()) {
    const hsetArgs = ['HSET', REDIS_NOTES_HASH];
    for (const n of cleaned) hsetArgs.push(n.id, JSON.stringify(n));
    const [, , newVer, newEpoch] = await redisPipeline([
      ['DEL', REDIS_NOTES_HASH],
      hsetArgs,
      ['INCR', REDIS_VERSION_KEY],
      ['INCR', REDIS_EPOCH_KEY],
      ['SET', REDIS_SEEDED_KEY, '1']
    ]);
    version = Number(newVer);
    resetEpoch = Number(newEpoch);
  } else {
    const store = loadLocalStore();
    store.notes = cleaned;
    store.version = (store.version || 1) + 1;
    store.resetEpoch = (store.resetEpoch || 1) + 1;
    saveLocalStore(store);
    version = store.version;
    resetEpoch = store.resetEpoch;
  }

  const activity = await recordActivity(session, 'imported', {
    detail: `Импортировано заметок: ${cleaned.length}`
  });

  return { vault: { version, resetEpoch, notes: cleaned }, activity };
}

// ============================================================================
// Activity & Presence
// ============================================================================
export async function getActivityList() {
  if (getRedisConfig()) {
    const raw = await redisCommand(['GET', REDIS_ACTIVITY_KEY]);
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return loadLocalStore().activity || [];
}

export async function recordActivity(
  session,
  action,
  { noteId = null, noteTitle = '', detail = '', change = null } = {}
) {
  const now = Date.now();
  const entry = {
    id: `act_${now}_${crypto.randomBytes(3).toString('hex')}`,
    uid: session.uid,
    name: session.name,
    color: session.color,
    action,
    noteId,
    noteTitle,
    detail,
    change,
    ts: now
  };

  let list = await getActivityList();

  if (
    action === 'edited' &&
    list.length > 0 &&
    list[0].uid === session.uid &&
    list[0].action === 'edited' &&
    list[0].noteId === noteId &&
    now - list[0].ts < 15_000
  ) {
    const prevChange = list[0].change;
    const sameSpot =
      prevChange &&
      change &&
      Math.abs((prevChange.line || 1) - (change.line || 1)) <= 6;

    if (sameSpot) {
      // Keep original "removed" baseline from start of burst while updating latest "added"
      const mergedChange = {
        line: Math.min(prevChange.line || 1, change.line || 1),
        endLine: Math.max(prevChange.endLine || 1, change.endLine || 1),
        heading: change.heading || prevChange.heading || '',
        removed: prevChange.removed?.length ? prevChange.removed : change.removed || [],
        added: change.added?.length ? change.added : prevChange.added || []
      };
      list[0] = { ...list[0], noteTitle, detail, change: mergedChange, ts: now };
    } else {
      // Different section of the same note — keep as its own clickable jump item!
      list = [entry, ...list].slice(0, MAX_ACTIVITY_ITEMS);
    }
  } else {
    list = [entry, ...list].slice(0, MAX_ACTIVITY_ITEMS);
  }

  if (getRedisConfig()) {
    await redisCommand(['SET', REDIS_ACTIVITY_KEY, JSON.stringify(list)]);
  } else {
    const store = loadLocalStore();
    store.activity = list;
    saveLocalStore(store);
  }
  return list;
}

export async function updatePresence(session, patch = {}) {
  const now = Date.now();
  const record = {
    uid: session.uid,
    name: session.name,
    color: session.color,
    noteId: patch.noteId ?? null,
    noteTitle: typeof patch.noteTitle === 'string' ? patch.noteTitle.slice(0, 120) : '',
    isTyping: Boolean(patch.isTyping),
    cursorLine: Number.isFinite(patch.cursorLine) ? Math.max(1, Math.floor(patch.cursorLine)) : 1,
    lastSeen: now
  };

  if (getRedisConfig()) {
    const [, rawMap] = await redisPipeline([
      ['HSET', REDIS_PRESENCE_KEY, session.uid, JSON.stringify(record)],
      ['HGETALL', REDIS_PRESENCE_KEY]
    ]);

    const active = [];
    const staleUids = [];
    if (Array.isArray(rawMap)) {
      for (let i = 0; i < rawMap.length; i += 2) {
        const uid = rawMap[i];
        try {
          const parsed = JSON.parse(rawMap[i + 1]);
          if (now - parsed.lastSeen <= PRESENCE_TTL_MS) active.push(parsed);
          else staleUids.push(uid);
        } catch {
          staleUids.push(uid);
        }
      }
    }
    if (staleUids.length > 0) {
      await redisCommand(['HDEL', REDIS_PRESENCE_KEY, ...staleUids]).catch(() => {});
    }
    active.sort((a, b) => b.lastSeen - a.lastSeen);
    return active;
  }

  const store = loadLocalStore();
  store.presence[session.uid] = record;
  const active = [];
  for (const [uid, rec] of Object.entries(store.presence)) {
    if (now - rec.lastSeen <= PRESENCE_TTL_MS) active.push(rec);
    else delete store.presence[uid];
  }
  saveLocalStore(store);
  active.sort((a, b) => b.lastSeen - a.lastSeen);
  return active;
}

export async function removePresence(uid) {
  if (!uid) return;
  if (getRedisConfig()) {
    await redisCommand(['HDEL', REDIS_PRESENCE_KEY, uid]).catch(() => {});
    return;
  }
  const store = loadLocalStore();
  delete store.presence[uid];
  saveLocalStore(store);
}

export async function reorganizeVaultInStore(session, { updates = [], noteId = null, noteTitle = '', detail = '' }) {
  if (!Array.isArray(updates) || updates.length === 0) {
    throw Object.assign(new Error('Нет изменений для перемещения'), { status: 400 });
  }

  const updateMap = new Map();
  for (const item of updates) {
    if (!item || typeof item.id !== 'string' || !item.id) continue;
    updateMap.set(item.id, item);
  }

  const now = Date.now();
  const sanitizeFolder = (raw) =>
    typeof raw === 'string'
      ? raw.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').replace(/\/{2,}/g, '/').slice(0, 140)
      : null;

  let notes;
  let version;
  let resetEpoch;
  let changedNotes = [];

  if (getRedisConfig()) {
    await ensureRedisSeeded();
    const [curVer, curEpoch, rawHash] = await redisPipeline([
      ['GET', REDIS_VERSION_KEY],
      ['GET', REDIS_EPOCH_KEY],
      ['HGETALL', REDIS_NOTES_HASH]
    ]);
    const liveNotes = parseRedisHash(rawHash);
    const hsetArgs = ['HSET', REDIS_NOTES_HASH];

    notes = liveNotes.map((n) => {
      const patch = updateMap.get(n.id);
      if (!patch) return n;
      const nextFolder = patch.folder !== undefined ? sanitizeFolder(patch.folder) : n.folder || '';
      const nextOrder = Number.isFinite(Number(patch.order)) ? Number(patch.order) : n.order;
      const folderChanged = nextFolder !== (n.folder || '');
      const orderChanged = nextOrder !== n.order;
      if (!folderChanged && !orderChanged) return n;

      // IMPORTANT: Preserve live content & title 100% untouched so concurrent teammates never lose edits!
      const updated = {
        ...n,
        folder: nextFolder,
        order: nextOrder,
        updatedAt: folderChanged ? now : n.updatedAt,
        updatedBy: folderChanged ? session.name : n.updatedBy,
        updatedByColor: folderChanged ? session.color : n.updatedByColor,
        revision: (n.revision || 1) + 1
      };
      changedNotes.push(updated);
      hsetArgs.push(updated.id, JSON.stringify(updated));
      return updated;
    });

    if (changedNotes.length > 0) {
      const [, newVer, epoch] = await redisPipeline([
        hsetArgs,
        ['INCR', REDIS_VERSION_KEY],
        ['GET', REDIS_EPOCH_KEY]
      ]);
      version = Number(newVer);
      resetEpoch = Number(epoch || curEpoch || 1);
    } else {
      version = Number(curVer || 1);
      resetEpoch = Number(curEpoch || 1);
    }
    notes = sortNotesList(notes);
  } else {
    const store = loadLocalStore();
    store.notes = store.notes.map((n) => {
      const patch = updateMap.get(n.id);
      if (!patch) return n;
      const nextFolder = patch.folder !== undefined ? sanitizeFolder(patch.folder) : n.folder || '';
      const nextOrder = Number.isFinite(Number(patch.order)) ? Number(patch.order) : n.order;
      const folderChanged = nextFolder !== (n.folder || '');
      const orderChanged = nextOrder !== n.order;
      if (!folderChanged && !orderChanged) return n;

      const updated = {
        ...n,
        folder: nextFolder,
        order: nextOrder,
        updatedAt: folderChanged ? now : n.updatedAt,
        updatedBy: folderChanged ? session.name : n.updatedBy,
        updatedByColor: folderChanged ? session.color : n.updatedByColor,
        revision: (n.revision || 1) + 1
      };
      changedNotes.push(updated);
      return updated;
    });

    if (changedNotes.length > 0) {
      store.version = (store.version || 1) + 1;
      saveLocalStore(store);
    }
    version = store.version || 1;
    resetEpoch = store.resetEpoch || 1;
    notes = sortNotesList(store.notes);
  }

  let activity;
  if (changedNotes.length > 0) {
    activity = await recordActivity(session, 'moved', {
      noteId: noteId || changedNotes[0]?.id || null,
      noteTitle: noteTitle || changedNotes[0]?.title || '',
      detail: String(detail || '').slice(0, 140)
    });
  } else {
    activity = await getActivityList();
  }

  return {
    vault: { version, resetEpoch, notes },
    activity,
    updatedCount: changedNotes.length
  };
}

export async function getOnlineUsers() {
  const now = Date.now();
  if (getRedisConfig()) {
    const rawMap = await redisCommand(['HGETALL', REDIS_PRESENCE_KEY]);
    const active = [];
    if (Array.isArray(rawMap)) {
      for (let i = 0; i < rawMap.length; i += 2) {
        try {
          const parsed = JSON.parse(rawMap[i + 1]);
          if (now - parsed.lastSeen <= PRESENCE_TTL_MS) active.push(parsed);
        } catch {
          // ignore
        }
      }
    }
    active.sort((a, b) => b.lastSeen - a.lastSeen);
    return active;
  }
  const store = loadLocalStore();
  return Object.values(store.presence || {})
    .filter((rec) => now - rec.lastSeen <= PRESENCE_TTL_MS)
    .sort((a, b) => b.lastSeen - a.lastSeen);
}
