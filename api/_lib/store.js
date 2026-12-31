import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { SEED_VAULT } from './seedData.js';

const PRESENCE_TTL_MS = 22_000;
const MAX_ACTIVITY_ITEMS = 50;

const REDIS_VAULT_KEY = 'spirebound:vault:v2';
const REDIS_PRESENCE_KEY = 'spirebound:presence:v2';
const REDIS_ACTIVITY_KEY = 'spirebound:activity:v2';

const LOCAL_STATE_FILE = path.resolve(process.cwd(), '.local-vault-state.json');

function getRedisConfig() {
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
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

function buildSeedState() {
  const notes = SEED_VAULT.notes.map((n) => ({
    id: n.id,
    title: n.title,
    folder: n.folder || '',
    content: n.content,
    updatedAt: n.updatedAt || Date.now(),
    updatedBy: n.updatedBy || 'Spirebound Vault',
    updatedByColor: '#a855f7',
    revision: 1
  }));
  return {
    version: 1,
    notes
  };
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

// ============================================================================
// Local file / Memory fallback store
// ============================================================================
let memoryStore = null;

function loadLocalStore() {
  const mode = getStorageMode();
  if (mode === 'local-file') {
    try {
      if (fs.existsSync(LOCAL_STATE_FILE)) {
        const parsed = JSON.parse(fs.readFileSync(LOCAL_STATE_FILE, 'utf8'));
        if (parsed && parsed.vault && Array.isArray(parsed.vault.notes)) {
          return parsed;
        }
      }
    } catch (err) {
      console.error('Failed reading local vault file:', err);
    }
    const fresh = {
      vault: buildSeedState(),
      presence: {},
      activity: []
    };
    saveLocalStore(fresh);
    return fresh;
  }

  if (!memoryStore) {
    memoryStore = {
      vault: buildSeedState(),
      presence: {},
      activity: []
    };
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
// Unified Store API
// ============================================================================
export async function getVaultData() {
  if (getRedisConfig()) {
    const raw = await redisCommand(['GET', REDIS_VAULT_KEY]);
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.notes) && parsed.notes.length > 0) {
          return parsed;
        }
      } catch {
        // fall through to seed
      }
    }
    const seeded = buildSeedState();
    await redisCommand(['SET', REDIS_VAULT_KEY, JSON.stringify(seeded)]);
    return seeded;
  }
  return loadLocalStore().vault;
}

export async function saveVaultData(vault) {
  vault.version = (vault.version || 0) + 1;
  if (getRedisConfig()) {
    await redisCommand(['SET', REDIS_VAULT_KEY, JSON.stringify(vault)]);
    return vault;
  }
  const store = loadLocalStore();
  store.vault = vault;
  saveLocalStore(store);
  return vault;
}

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

export async function recordActivity(session, action, { noteId = null, noteTitle = '', detail = '' } = {}) {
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
    ts: now
  };

  let list = await getActivityList();

  // Coalesce rapid consecutive edits by the same user on the same note within 15s
  if (
    action === 'edited' &&
    list.length > 0 &&
    list[0].uid === session.uid &&
    list[0].action === 'edited' &&
    list[0].noteId === noteId &&
    now - list[0].ts < 15_000
  ) {
    list[0] = { ...list[0], noteTitle, detail, ts: now };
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
        const val = rawMap[i + 1];
        try {
          const parsed = JSON.parse(val);
          if (now - parsed.lastSeen <= PRESENCE_TTL_MS) {
            active.push(parsed);
          } else {
            staleUids.push(uid);
          }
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
    if (now - rec.lastSeen <= PRESENCE_TTL_MS) {
      active.push(rec);
    } else {
      delete store.presence[uid];
    }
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

export async function resetVaultToSeed(session) {
  const seeded = buildSeedState();
  const current = await getVaultData();
  seeded.version = (current.version || 0) + 1;

  if (getRedisConfig()) {
    await redisCommand(['SET', REDIS_VAULT_KEY, JSON.stringify(seeded)]);
  } else {
    const store = loadLocalStore();
    store.vault = seeded;
    saveLocalStore(store);
  }
  const activity = await recordActivity(session, 'reset', {
    detail: 'Восстановлена базовая версия Spirebound'
  });
  return { vault: seeded, activity };
}

export async function importVaultNotes(session, incomingNotes) {
  const current = await getVaultData();
  const cleaned = incomingNotes.map((n, i) => ({
    id:
      typeof n.id === 'string' && n.id.trim()
        ? n.id.trim()
        : `note_imp_${Date.now()}_${i}`,
    title: typeof n.title === 'string' && n.title.trim() ? n.title.trim().slice(0, 120) : 'Без названия',
    folder: typeof n.folder === 'string' ? n.folder.trim().replace(/^\/+|\/+$/g, '') : '',
    content: typeof n.content === 'string' ? n.content : '',
    updatedAt: Number.isFinite(n.updatedAt) ? n.updatedAt : Date.now(),
    updatedBy: session.name,
    updatedByColor: session.color,
    revision: Number.isFinite(n.revision) ? n.revision : 1
  }));

  const nextVault = {
    version: (current.version || 0) + 1,
    notes: cleaned
  };

  if (getRedisConfig()) {
    await redisCommand(['SET', REDIS_VAULT_KEY, JSON.stringify(nextVault)]);
  } else {
    const store = loadLocalStore();
    store.vault = nextVault;
    saveLocalStore(store);
  }

  const activity = await recordActivity(session, 'imported', {
    detail: `Импортировано заметок: ${cleaned.length}`
  });
  return { vault: nextVault, activity };
}
