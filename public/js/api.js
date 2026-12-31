async function requestJson(url, options = {}) {
  const resp = await fetch(url, {
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {})
    },
    ...options
  });

  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const err = new Error(data.error || `HTTP ${resp.status}`);
    err.status = resp.status;
    throw err;
  }
  return data;
}

export const api = {
  checkAuth() {
    return requestJson('/api/auth', { method: 'GET' });
  },
  login({ password, name, color }) {
    return requestJson('/api/auth', {
      method: 'POST',
      body: JSON.stringify({ password, name, color })
    });
  },
  logout() {
    return requestJson('/api/auth', { method: 'DELETE' });
  },
  fetchVault() {
    return requestJson('/api/vault', { method: 'GET' });
  },
  resetVault() {
    return requestJson('/api/vault', {
      method: 'POST',
      body: JSON.stringify({ action: 'reset' })
    });
  },
  importVault(notes) {
    return requestJson('/api/vault', {
      method: 'POST',
      body: JSON.stringify({ action: 'import', notes })
    });
  },
  hydrateVault({ notes, version, resetEpoch }) {
    return requestJson('/api/vault', {
      method: 'POST',
      body: JSON.stringify({ action: 'hydrate', notes, version, resetEpoch })
    });
  },
  createNote({ title, folder, content }) {
    return requestJson('/api/notes', {
      method: 'POST',
      body: JSON.stringify({ title, folder, content })
    });
  },
  updateNote({ id, title, folder, content, actionType, logActivity = true, diffBaseContent = null, diffBaseTitle = null }) {
    return requestJson('/api/notes', {
      method: 'PUT',
      body: JSON.stringify({
        id,
        title,
        folder,
        content,
        actionType,
        logActivity,
        diffBaseContent,
        diffBaseTitle
      })
    });
  },
  deleteNote(id) {
    return requestJson('/api/notes', {
      method: 'DELETE',
      body: JSON.stringify({ id })
    });
  },
  sync({ clientVersion, clientEpoch, noteId, noteTitle, isTyping, cursorLine }) {
    return requestJson('/api/sync', {
      method: 'POST',
      body: JSON.stringify({ clientVersion, clientEpoch, noteId, noteTitle, isTyping, cursorLine })
    });
  },
  aiStatus() {
    return requestJson('/api/ai', { method: 'GET' });
  },
  aiGenerate(payload, sessionKey = '') {
    const headers = sessionKey ? { 'X-Gemini-Key': sessionKey } : {};
    return requestJson('/api/ai', {
      method: 'POST',
      headers,
      body: JSON.stringify(payload)
    });
  }
};
