import { api } from './api.js';
import {
  escapeHtml,
  extractHeadings,
  extractTags,
  extractWikilinks,
  renderMarkdown
} from './markdown.js';
import { KnowledgeGraph } from './graph.js';

const PREF_NAME_KEY = 'spirebound_user_name';
const PREF_COLOR_KEY = 'spirebound_user_color';
const SYNC_INTERVAL_MS = 1600;
const SAVE_DEBOUNCE_MS = 550;

const state = {
  user: null,
  colors: ['#a855f7', '#f59e0b', '#10b981', '#38bdf8', '#f43f5e', '#ec4899', '#14b8a6', '#eab308'],
  selectedColor: localStorage.getItem(PREF_COLOR_KEY) || '#f59e0b',
  notes: [],
  version: 0,
  storageMode: 'local-file',
  activeNoteId: null,
  onlineUsers: [],
  activity: [],
  searchQuery: '',
  tagFilter: null,
  viewMode: window.innerWidth < 640 ? 'preview' : 'split',
  rightTab: 'live',
  collapsedFolders: new Set(),
  isTyping: false,
  typingTimer: null,
  dirtyNoteId: null,
  saveTimer: null,
  syncTimer: null,
  inFlightSync: false,
  switcherIndex: 0
};

let graph = null;
let confirmCallback = null;
let mermaidReady = false;
let broadcastChannel = null;

try {
  broadcastChannel = new BroadcastChannel('spirebound_obsidian_live_v2');
  broadcastChannel.onmessage = (ev) => {
    if (ev.data?.type === 'PING_SYNC' && state.user) {
      runSyncNow();
    }
  };
} catch {
  // Ignore when unavailable
}

// ============================================================================
// DOM References
// ============================================================================
const el = {
  authGate: document.getElementById('authGate'),
  authForm: document.getElementById('authForm'),
  authNameInput: document.getElementById('authNameInput'),
  authPasswordInput: document.getElementById('authPasswordInput'),
  togglePasswordBtn: document.getElementById('togglePasswordBtn'),
  authColorPicker: document.getElementById('authColorPicker'),
  authError: document.getElementById('authError'),
  authSubmitBtn: document.getElementById('authSubmitBtn'),

  appShell: document.getElementById('appShell'),
  mobileOverlay: document.getElementById('mobileOverlay'),
  leftSidebar: document.getElementById('leftSidebar'),
  rightSidebar: document.getElementById('rightSidebar'),

  vaultCountMeta: document.getElementById('vaultCountMeta'),
  newNoteBtn: document.getElementById('newNoteBtn'),
  searchInput: document.getElementById('searchInput'),
  clearSearchBtn: document.getElementById('clearSearchBtn'),
  activeTagFilter: document.getElementById('activeTagFilter'),
  activeTagName: document.getElementById('activeTagName'),
  clearTagFilterBtn: document.getElementById('clearTagFilterBtn'),
  collapseFoldersBtn: document.getElementById('collapseFoldersBtn'),
  folderTree: document.getElementById('folderTree'),
  tagsList: document.getElementById('tagsList'),

  exportJsonBtn: document.getElementById('exportJsonBtn'),
  importJsonBtn: document.getElementById('importJsonBtn'),
  importFileInput: document.getElementById('importFileInput'),
  exportMdBtn: document.getElementById('exportMdBtn'),
  resetVaultBtn: document.getElementById('resetVaultBtn'),
  currentUserDot: document.getElementById('currentUserDot'),
  currentUserName: document.getElementById('currentUserName'),
  logoutBtn: document.getElementById('logoutBtn'),

  toggleLeftBtn: document.getElementById('toggleLeftBtn'),
  toggleRightBtn: document.getElementById('toggleRightBtn'),
  noteFolderInput: document.getElementById('noteFolderInput'),
  noteTitleInput: document.getElementById('noteTitleInput'),
  onlineStripBtn: document.getElementById('onlineStripBtn'),
  onlineAvatars: document.getElementById('onlineAvatars'),
  onlineCountLabel: document.getElementById('onlineCountLabel'),
  collabBanner: document.getElementById('collabBanner'),

  formattingToolbar: document.getElementById('formattingToolbar'),
  insertTableBtn: document.getElementById('insertTableBtn'),
  quickSwitcherBtn: document.getElementById('quickSwitcherBtn'),
  editorPane: document.getElementById('editorPane'),
  previewPane: document.getElementById('previewPane'),
  fullGraphPane: document.getElementById('fullGraphPane'),
  markdownEditor: document.getElementById('markdownEditor'),
  markdownPreview: document.getElementById('markdownPreview'),

  statusWords: document.getElementById('statusWords'),
  statusLinks: document.getElementById('statusLinks'),
  statusEditedBy: document.getElementById('statusEditedBy'),
  storageBadgeBtn: document.getElementById('storageBadgeBtn'),
  storageDot: document.getElementById('storageDot'),
  storageLabel: document.getElementById('storageLabel'),
  syncDot: document.getElementById('syncDot'),
  syncStatusText: document.getElementById('syncStatusText'),

  miniGraphCanvas: document.getElementById('miniGraphCanvas'),
  fullGraphCanvas: document.getElementById('fullGraphCanvas'),
  miniGraphResetBtn: document.getElementById('miniGraphResetBtn'),
  miniGraphExpandBtn: document.getElementById('miniGraphExpandBtn'),
  graphZoomInBtn: document.getElementById('graphZoomInBtn'),
  graphZoomOutBtn: document.getElementById('graphZoomOutBtn'),
  graphResetBtn: document.getElementById('graphResetBtn'),

  tabLiveBtn: document.getElementById('tabLiveBtn'),
  tabLinksBtn: document.getElementById('tabLinksBtn'),
  tabOnlineBadge: document.getElementById('tabOnlineBadge'),
  backlinksCount: document.getElementById('backlinksCount'),
  rightTabLive: document.getElementById('rightTabLive'),
  rightTabLinks: document.getElementById('rightTabLinks'),
  onlineUsersList: document.getElementById('onlineUsersList'),
  activityFeed: document.getElementById('activityFeed'),
  backlinksList: document.getElementById('backlinksList'),
  outlineList: document.getElementById('outlineList'),

  quickSwitcherModal: document.getElementById('quickSwitcherModal'),
  quickSwitcherInput: document.getElementById('quickSwitcherInput'),
  quickSwitcherList: document.getElementById('quickSwitcherList'),

  newNoteModal: document.getElementById('newNoteModal'),
  newNoteForm: document.getElementById('newNoteForm'),
  newNoteTitleInput: document.getElementById('newNoteTitleInput'),
  newNoteFolderInput: document.getElementById('newNoteFolderInput'),
  folderSuggestions: document.getElementById('folderSuggestions'),
  cancelNewNoteBtn: document.getElementById('cancelNewNoteBtn'),

  confirmModal: document.getElementById('confirmModal'),
  confirmTitle: document.getElementById('confirmTitle'),
  confirmMessage: document.getElementById('confirmMessage'),
  confirmCancelBtn: document.getElementById('confirmCancelBtn'),
  confirmOkBtn: document.getElementById('confirmOkBtn'),

  storageInfoModal: document.getElementById('storageInfoModal'),
  storageInfoSummary: document.getElementById('storageInfoSummary'),
  closeStorageInfoBtn: document.getElementById('closeStorageInfoBtn'),

  toast: document.getElementById('toast')
};

// ============================================================================
// Helpers
// ============================================================================
function getActiveNote() {
  return state.notes.find((n) => n.id === state.activeNoteId) || null;
}

function getCursorLine() {
  const editor = el.markdownEditor;
  if (!editor) return 1;
  const pos = editor.selectionStart || 0;
  return editor.value.slice(0, pos).split('\n').length;
}

function formatRelativeTime(ts) {
  if (!ts) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 6) return 'только что';
  if (diffSec < 60) return `${diffSec} сек назад`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins} мин назад`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs} ч назад`;
  return new Date(ts).toLocaleDateString('ru-RU');
}

let toastTimer;
function showToast(message) {
  el.toast.textContent = message;
  el.toast.classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.toast.classList.remove('visible'), 2500);
}

function setSyncState(mode, text) {
  el.syncDot.className =
    mode === 'syncing'
      ? 'status-dot status-dot-sync'
      : mode === 'warn'
        ? 'status-dot status-dot-warn'
        : 'status-dot status-dot-ok';
  el.syncStatusText.textContent = text;
}

function renderStorageModeBadge() {
  if (state.storageMode === 'cloud-redis') {
    el.storageDot.className = 'status-dot status-dot-ok';
    el.storageLabel.textContent = 'Облако (Redis Live)';
  } else if (state.storageMode === 'local-file') {
    el.storageDot.className = 'status-dot status-dot-ok';
    el.storageLabel.textContent = 'Локальный сервер';
  } else {
    el.storageDot.className = 'status-dot status-dot-warn';
    el.storageLabel.textContent = 'Временная память • Настроить облако';
  }
}

// ============================================================================
// Auth Flow
// ============================================================================
function renderColorPicker() {
  el.authColorPicker.innerHTML = state.colors
    .map(
      (c) =>
        `<button type="button" class="color-swatch ${c === state.selectedColor ? 'selected' : ''}" data-color="${c}" style="background:${c}" aria-label="Выбрать цвет ${c}"></button>`
    )
    .join('');

  el.authColorPicker.querySelectorAll('.color-swatch').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.selectedColor = btn.dataset.color;
      localStorage.setItem(PREF_COLOR_KEY, state.selectedColor);
      renderColorPicker();
    });
  });
}

async function initAuth() {
  el.authNameInput.value = localStorage.getItem(PREF_NAME_KEY) || '';
  renderColorPicker();

  try {
    const info = await api.checkAuth();
    if (Array.isArray(info.colors)) {
      state.colors = info.colors;
      renderColorPicker();
    }
    state.storageMode = info.storageMode || state.storageMode;
    if (info.authenticated && info.user) {
      state.user = info.user;
      await enterWorkspace();
      return;
    }
  } catch (err) {
    console.error('Auth check failed:', err);
  }

  el.authGate.classList.remove('hidden');
  el.appShell.classList.add('hidden');
  el.authPasswordInput.focus();
}

el.togglePasswordBtn.addEventListener('click', () => {
  const isPwd = el.authPasswordInput.type === 'password';
  el.authPasswordInput.type = isPwd ? 'text' : 'password';
});

el.authForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  el.authError.classList.add('hidden');
  el.authSubmitBtn.disabled = true;
  el.authSubmitBtn.textContent = 'Проверка кода...';

  const name = el.authNameInput.value.trim() || 'Путник';
  const password = el.authPasswordInput.value;

  try {
    const res = await api.login({
      name,
      password,
      color: state.selectedColor
    });
    localStorage.setItem(PREF_NAME_KEY, res.user.name);
    localStorage.setItem(PREF_COLOR_KEY, res.user.color);
    state.user = res.user;
    state.storageMode = res.storageMode || state.storageMode;
    el.authPasswordInput.value = '';
    await enterWorkspace();
  } catch (err) {
    el.authError.textContent = err.message || 'Ошибка входа';
    el.authError.classList.remove('hidden');
  } finally {
    el.authSubmitBtn.disabled = false;
    el.authSubmitBtn.textContent = 'Войти в хранилище';
  }
});

el.logoutBtn.addEventListener('click', async () => {
  clearInterval(state.syncTimer);
  try {
    await api.logout();
  } catch {
    // ignore
  }
  state.user = null;
  el.appShell.classList.add('hidden');
  el.authGate.classList.remove('hidden');
  el.authPasswordInput.focus();
});

// ============================================================================
// Workspace Boot & Realtime Sync
// ============================================================================
async function enterWorkspace() {
  el.authGate.classList.add('hidden');
  el.appShell.classList.remove('hidden');
  el.currentUserName.textContent = state.user.name;
  el.currentUserDot.style.background = state.user.color;

  if (!graph) {
    graph = new KnowledgeGraph({
      miniCanvas: el.miniGraphCanvas,
      fullCanvas: el.fullGraphCanvas,
      onSelectTitle: (title) => openOrCreateNoteByTitle(title)
    });
  }

  if (window.mermaid && !mermaidReady) {
    window.mermaid.initialize({
      startOnLoad: false,
      theme: 'dark',
      securityLevel: 'strict'
    });
    mermaidReady = true;
  }

  setSyncState('syncing', 'Загрузка базы...');
  try {
    const data = await api.fetchVault();
    state.notes = data.notes || [];
    state.version = data.version || 0;
    state.onlineUsers = data.onlineUsers || [];
    state.activity = data.activity || [];
    state.storageMode = data.storageMode || state.storageMode;

    const hashId = location.hash ? decodeURIComponent(location.hash.slice(1)) : null;
    const target = state.notes.find((n) => n.id === hashId) || state.notes[0];
    state.activeNoteId = target ? target.id : null;

    setViewMode(state.viewMode);
    renderStorageModeBadge();
    renderAll(false);
    graph.resize();
    setSyncState('ok', 'Синхронизировано');
    startSyncLoop();
  } catch (err) {
    setSyncState('warn', 'Ошибка загрузки');
    showToast(err.message || 'Не удалось загрузить заметки');
  }
}

function startSyncLoop() {
  clearInterval(state.syncTimer);
  runSyncNow();
  state.syncTimer = setInterval(runSyncNow, SYNC_INTERVAL_MS);
}

async function runSyncNow() {
  if (!state.user || state.inFlightSync) return;
  state.inFlightSync = true;
  try {
    const active = getActiveNote();
    const res = await api.sync({
      clientVersion: state.version,
      noteId: active?.id || null,
      noteTitle: active?.title || '',
      isTyping: state.isTyping,
      cursorLine: getCursorLine()
    });

    state.onlineUsers = res.onlineUsers || [];
    state.activity = res.activity || [];
    state.storageMode = res.storageMode || state.storageMode;
    renderStorageModeBadge();

    if (res.changed && Array.isArray(res.notes)) {
      applyRemoteNotes(res.notes, res.version);
    }

    renderPresenceAndActivity();
    renderFolderTree();
    graph?.sync(state.notes, getActiveNote(), state.onlineUsers);
  } catch (err) {
    if (err.status === 401) {
      clearInterval(state.syncTimer);
      el.appShell.classList.add('hidden');
      el.authGate.classList.remove('hidden');
      showToast('Сессия истекла, введите код доступа снова');
    } else {
      setSyncState('warn', 'Переподключение...');
    }
  } finally {
    state.inFlightSync = false;
  }
}

function applyRemoteNotes(remoteNotes, remoteVersion) {
  // Preserve unsaved local draft of the note the user is actively typing in
  const merged = remoteNotes.map((rn) => {
    if (state.dirtyNoteId && rn.id === state.dirtyNoteId) {
      const localDraft = state.notes.find((ln) => ln.id === rn.id);
      if (localDraft) return localDraft;
    }
    return rn;
  });

  state.notes = merged;
  state.version = remoteVersion;

  if (!state.notes.find((n) => n.id === state.activeNoteId)) {
    state.activeNoteId = state.notes[0]?.id || null;
  }

  renderAll(true);
  setSyncState('ok', 'Обновлено в реальном времени');
}

// ============================================================================
// CRUD Operations
// ============================================================================
function selectNote(id) {
  if (state.dirtyNoteId && state.dirtyNoteId !== id) {
    flushPendingSave();
  }
  state.activeNoteId = id;
  location.hash = encodeURIComponent(id);
  if (state.viewMode === 'graph') {
    setViewMode(window.innerWidth < 640 ? 'preview' : 'split');
  }
  renderAll(false);
  closeMobileSidebars();
  runSyncNow();
}

function scheduleSave(actionType = 'edited') {
  const note = getActiveNote();
  if (!note) return;
  state.dirtyNoteId = note.id;
  setSyncState('syncing', 'Сохранение...');
  clearTimeout(state.saveTimer);
  state.saveTimer = setTimeout(() => flushPendingSave(actionType), SAVE_DEBOUNCE_MS);
}

async function flushPendingSave(actionType = 'edited') {
  clearTimeout(state.saveTimer);
  const noteId = state.dirtyNoteId;
  if (!noteId) return;
  const note = state.notes.find((n) => n.id === noteId);
  if (!note) {
    state.dirtyNoteId = null;
    return;
  }

  try {
    const res = await api.updateNote({
      id: note.id,
      title: note.title,
      folder: note.folder,
      content: note.content,
      actionType
    });
    if (state.dirtyNoteId === noteId) {
      state.dirtyNoteId = null;
    }
    Object.assign(note, res.note);
    state.version = res.version;
    state.activity = res.activity || state.activity;
    setSyncState('ok', 'Синхронизировано');
    renderStatusBar();
    renderPresenceAndActivity();
    broadcastChannel?.postMessage({ type: 'PING_SYNC' });
  } catch (err) {
    setSyncState('warn', 'Ошибка сохранения');
    showToast(err.message || 'Не удалось сохранить заметку');
  }
}

async function createNoteImmediate(title, folder = 'Spirebound', content) {
  try {
    setSyncState('syncing', 'Создание...');
    const res = await api.createNote({ title, folder, content });
    state.notes.unshift(res.note);
    state.version = res.version;
    state.activity = res.activity || state.activity;
    state.onlineUsers = res.onlineUsers || state.onlineUsers;
    selectNote(res.note.id);
    showToast(`Создана заметка «${res.note.title}»`);
    setSyncState('ok', 'Синхронизировано');
    broadcastChannel?.postMessage({ type: 'PING_SYNC' });
  } catch (err) {
    showToast(err.message || 'Не удалось создать заметку');
  }
}

function openOrCreateNoteByTitle(title) {
  const existing = state.notes.find(
    (n) => (n.title || '').toLowerCase() === title.toLowerCase()
  );
  if (existing) {
    selectNote(existing.id);
  } else {
    const currentFolder = getActiveNote()?.folder || 'Spirebound';
    createNoteImmediate(title, currentFolder);
  }
}

function askDeleteNote(id) {
  const note = state.notes.find((n) => n.id === id);
  if (!note) return;
  openConfirm(
    'Удалить заметку?',
    `Заметка «${note.title}» будет удалена для всех участников хранилища.`,
    async () => {
      try {
        const res = await api.deleteNote(id);
        state.notes = state.notes.filter((n) => n.id !== id);
        state.version = res.version;
        state.activity = res.activity || state.activity;
        if (state.activeNoteId === id) {
          state.activeNoteId = state.notes[0]?.id || null;
        }
        renderAll(false);
        showToast(`Удалена заметка «${note.title}»`);
        broadcastChannel?.postMessage({ type: 'PING_SYNC' });
      } catch (err) {
        showToast(err.message || 'Ошибка удаления');
      }
    }
  );
}

// ============================================================================
// Rendering
// ============================================================================
function renderAll(fromRemote = false) {
  renderFolderTree();
  renderTags();
  renderEditor(fromRemote);
  renderPreviewAndLinks();
  renderStatusBar();
  renderPresenceAndActivity();
  graph?.sync(state.notes, getActiveNote(), state.onlineUsers);
}

function getFilteredNotes() {
  const q = state.searchQuery.trim().toLowerCase();
  return state.notes.filter((note) => {
    const matchesQ =
      !q ||
      (note.title || '').toLowerCase().includes(q) ||
      (note.folder || '').toLowerCase().includes(q) ||
      (note.content || '').toLowerCase().includes(q);
    const matchesTag = !state.tagFilter || extractTags(note.content).includes(state.tagFilter);
    return matchesQ && matchesTag;
  });
}

function buildFolderTreeData(notes) {
  const root = { name: '', path: '', folders: new Map(), notes: [] };
  for (const note of notes) {
    const folderPath = (note.folder || '').trim();
    if (!folderPath) {
      root.notes.push(note);
      continue;
    }
    const segments = folderPath.split('/').filter(Boolean);
    let cursor = root;
    let curPath = '';
    for (const seg of segments) {
      curPath = curPath ? `${curPath}/${seg}` : seg;
      if (!cursor.folders.has(seg)) {
        cursor.folders.set(seg, { name: seg, path: curPath, folders: new Map(), notes: [] });
      }
      cursor = cursor.folders.get(seg);
    }
    cursor.notes.push(note);
  }
  return root;
}

function renderFolderTree() {
  const filtered = getFilteredNotes();
  el.vaultCountMeta.textContent = `${state.notes.length} заметок`;

  const onlineByNote = new Map();
  for (const u of state.onlineUsers) {
    if (!u.noteId) continue;
    if (!onlineByNote.has(u.noteId)) onlineByNote.set(u.noteId, []);
    onlineByNote.get(u.noteId).push(u);
  }

  if (filtered.length === 0) {
    el.folderTree.innerHTML = '<div class="empty-muted" style="padding:12px">Заметки не найдены</div>';
    return;
  }

  const tree = buildFolderTreeData(filtered);
  const renderNoteRow = (note) => {
    const active = note.id === state.activeNoteId;
    const viewers = (onlineByNote.get(note.id) || []).filter((u) => u.uid !== state.user?.uid);
    const dotsHtml = viewers
      .map(
        (v) =>
          `<span class="presence-dot ${v.isTyping ? 'typing' : ''}" style="background:${escapeHtml(v.color)}" title="${escapeHtml(v.name)}${v.isTyping ? ' печатает...' : ' смотрит'}"></span>`
      )
      .join('');

    return `
      <div class="tree-note-row ${active ? 'active' : ''}" data-note-id="${escapeHtml(note.id)}" role="button" tabindex="0">
        <div class="tree-note-main">
          <svg class="tree-note-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
            <polyline points="14 2 14 8 20 8"></polyline>
          </svg>
          <span class="tree-note-title">${escapeHtml(note.title || 'Без названия')}</span>
        </div>
        <div class="tree-note-meta">
          ${dotsHtml ? `<span class="tree-presence-dots">${dotsHtml}</span>` : ''}
          <button type="button" class="tree-delete-btn" data-delete-id="${escapeHtml(note.id)}" title="Удалить заметку" aria-label="Удалить заметку">✕</button>
        </div>
      </div>
    `;
  };

  const renderNode = (node) => {
    let out = '';
    for (const note of node.notes) {
      out += renderNoteRow(note);
    }
    const folders = Array.from(node.folders.values()).sort((a, b) => a.name.localeCompare(b.name, 'ru'));
    for (const folder of folders) {
      const isOpen = !state.collapsedFolders.has(folder.path) || Boolean(state.searchQuery.trim());
      out += `
        <div class="tree-folder">
          <button type="button" class="tree-folder-btn ${isOpen ? 'open' : ''}" data-folder-path="${escapeHtml(folder.path)}">
            <svg class="tree-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4">
              <polyline points="9 18 15 12 9 6"></polyline>
            </svg>
            <span>${escapeHtml(folder.name)}</span>
          </button>
          <div class="tree-children ${isOpen ? '' : 'hidden'}">${renderNode(folder)}</div>
        </div>
      `;
    }
    return out;
  };

  el.folderTree.innerHTML = renderNode(tree);
}

function renderTags() {
  const counts = {};
  for (const n of state.notes) {
    for (const tag of extractTags(n.content)) {
      counts[tag] = (counts[tag] || 0) + 1;
    }
  }
  const sorted = Object.entries(counts).sort((a, b) => b[1] - a[1]);
  if (sorted.length === 0) {
    el.tagsList.innerHTML = '<span class="empty-muted">Нет тегов</span>';
    return;
  }
  el.tagsList.innerHTML = sorted
    .map(
      ([tag, count]) =>
        `<button type="button" class="tag-btn ${state.tagFilter === tag ? 'active' : ''}" data-tag="${escapeHtml(tag)}">${escapeHtml(tag)} <span style="opacity:0.65">${count}</span></button>`
    )
    .join('');
}

function setTagFilter(tag) {
  state.tagFilter = state.tagFilter === tag ? null : tag;
  if (state.tagFilter) {
    el.activeTagFilter.classList.remove('hidden');
    el.activeTagName.textContent = state.tagFilter;
  } else {
    el.activeTagFilter.classList.add('hidden');
  }
  renderFolderTree();
  renderTags();
}

function renderEditor(fromRemote = false) {
  const note = getActiveNote();
  if (!note) {
    el.noteTitleInput.value = '';
    el.noteFolderInput.value = '';
    el.markdownEditor.value = '';
    return;
  }

  if (!fromRemote || document.activeElement !== el.noteTitleInput) {
    el.noteTitleInput.value = note.title || '';
  }
  if (!fromRemote || document.activeElement !== el.noteFolderInput) {
    el.noteFolderInput.value = note.folder || '';
  }
  if (!fromRemote || document.activeElement !== el.markdownEditor) {
    el.markdownEditor.value = note.content || '';
  } else if (fromRemote && state.dirtyNoteId !== note.id && el.markdownEditor.value !== note.content) {
    // Another teammate updated the active note while we have no unsaved draft
    const selStart = el.markdownEditor.selectionStart;
    const selEnd = el.markdownEditor.selectionEnd;
    el.markdownEditor.value = note.content;
    el.markdownEditor.setSelectionRange(
      Math.min(selStart, note.content.length),
      Math.min(selEnd, note.content.length)
    );
  }
}

async function renderMermaidDiagrams() {
  if (!window.mermaid) return;
  const blocks = el.markdownPreview.querySelectorAll('.mermaid');
  if (blocks.length === 0) return;
  try {
    await window.mermaid.run({ nodes: blocks });
  } catch (err) {
    console.warn('Mermaid render skipped:', err);
  }
}

function renderPreviewAndLinks() {
  const note = getActiveNote();
  if (!note) {
    el.markdownPreview.innerHTML = '';
    el.backlinksList.innerHTML = '';
    el.outlineList.innerHTML = '';
    return;
  }

  el.markdownPreview.innerHTML = renderMarkdown(note.content, state.notes);
  renderMermaidDiagrams();

  // Backlinks
  const targetLower = (note.title || '').toLowerCase();
  const backlinks = state.notes.filter(
    (n) =>
      n.id !== note.id &&
      extractWikilinks(n.content).some((l) => l.toLowerCase() === targetLower)
  );
  el.backlinksCount.textContent = backlinks.length;

  if (backlinks.length === 0) {
    el.backlinksList.innerHTML = '<div class="empty-muted">Нет обратных ссылок</div>';
  } else {
    el.backlinksList.innerHTML = backlinks
      .map((bn) => {
        const snippetLine =
          bn.content
            .split('\n')
            .find((l) => l.toLowerCase().includes(`[[${targetLower}`)) || bn.content.slice(0, 90);
        return `
          <div class="backlink-card" data-note-id="${escapeHtml(bn.id)}" role="button" tabindex="0">
            <div class="backlink-title">${escapeHtml(bn.title)}</div>
            <div class="backlink-snippet">${escapeHtml(snippetLine.trim())}</div>
          </div>
        `;
      })
      .join('');
  }

  // Outline
  const headings = extractHeadings(note.content);
  if (headings.length === 0) {
    el.outlineList.innerHTML = '<div class="empty-muted">Нет заголовков</div>';
  } else {
    el.outlineList.innerHTML = headings
      .map(
        (h) =>
          `<div class="outline-item outline-l${h.level}" data-heading-id="${escapeHtml(h.id)}" role="button" tabindex="0">${escapeHtml(h.text)}</div>`
      )
      .join('');
  }
}

function renderStatusBar() {
  const note = getActiveNote();
  if (!note) return;
  const words = note.content.trim() ? note.content.trim().split(/\s+/).length : 0;
  const links = extractWikilinks(note.content).length;
  el.statusWords.textContent = `${words} слов`;
  el.statusLinks.textContent = `${links} ссылок`;
  el.statusEditedBy.textContent = note.updatedBy
    ? `Обновил: ${note.updatedBy} (${formatRelativeTime(note.updatedAt)})`
    : '';
}

function actionToRussian(action) {
  switch (action) {
    case 'joined':
      return 'вошёл в хранилище';
    case 'created':
      return 'создал заметку';
    case 'edited':
      return 'редактирует';
    case 'renamed':
      return 'переименовал';
    case 'toggled_task':
      return 'отметил задачу в';
    case 'deleted':
      return 'удалил заметку';
    case 'imported':
      return 'импортировал базу';
    case 'reset':
      return 'сбросил базу';
    default:
      return 'обновил';
  }
}

function renderPresenceAndActivity() {
  const users = state.onlineUsers || [];
  el.onlineCountLabel.textContent = `${users.length} онлайн`;
  el.tabOnlineBadge.textContent = users.length;

  el.onlineAvatars.innerHTML = users
    .slice(0, 5)
    .map(
      (u) =>
        `<span class="avatar-pill" style="background:${escapeHtml(u.color)}" title="${escapeHtml(u.name)} — ${escapeHtml(u.noteTitle || 'в обзоре')}">${escapeHtml((u.name || '?')[0].toUpperCase())}</span>`
    )
    .join('');

  // Collaborator banner on active note
  const active = getActiveNote();
  const peersHere = active
    ? users.filter((u) => u.uid !== state.user?.uid && u.noteId === active.id)
    : [];
  if (peersHere.length > 0) {
    el.collabBanner.classList.remove('hidden');
    el.collabBanner.innerHTML = peersHere
      .map(
        (p) =>
          `<span><span class="presence-dot ${p.isTyping ? 'typing' : ''}" style="background:${escapeHtml(p.color)};margin-right:5px"></span><strong>${escapeHtml(p.name)}</strong> ${p.isTyping ? `сейчас печатает (строка ${p.cursorLine})` : `просматривает эту заметку`}</span>`
      )
      .join(' • ');
  } else {
    el.collabBanner.classList.add('hidden');
  }

  // Right sidebar: Online roster
  if (users.length === 0) {
    el.onlineUsersList.innerHTML = '<div class="empty-muted">Никого нет онлайн</div>';
  } else {
    el.onlineUsersList.innerHTML = users
      .map((u) => {
        const isMe = u.uid === state.user?.uid;
        return `
          <div class="online-row" data-note-id="${escapeHtml(u.noteId || '')}" role="button" tabindex="0">
            <div class="online-row-top">
              <span class="online-user-label">
                <span class="presence-dot ${u.isTyping ? 'typing' : ''}" style="background:${escapeHtml(u.color)}"></span>
                <span>${escapeHtml(u.name)}${isMe ? ' (вы)' : ''}</span>
              </span>
              ${u.isTyping ? '<span class="typing-pill">печатает</span>' : ''}
            </div>
            <div class="online-note-meta">
              ${u.noteTitle ? `Заметка: ${escapeHtml(u.noteTitle)} • стр. ${u.cursorLine || 1}` : 'Открывает хранилище'}
            </div>
          </div>
        `;
      })
      .join('');
  }

  // Right sidebar: Activity feed
  const feed = state.activity || [];
  if (feed.length === 0) {
    el.activityFeed.innerHTML = '<div class="empty-muted">Пока нет событий</div>';
  } else {
    el.activityFeed.innerHTML = feed
      .slice(0, 25)
      .map((item) => {
        const targetHtml = item.noteTitle
          ? ` <span class="activity-target">«${escapeHtml(item.noteTitle)}»</span>`
          : '';
        const detailHtml = item.detail ? ` <span style="color:var(--text-muted)">${escapeHtml(item.detail)}</span>` : '';
        return `
          <div class="activity-item" data-note-id="${escapeHtml(item.noteId || '')}">
            <span class="presence-dot" style="background:${escapeHtml(item.color || '#a855f7')};margin-right:6px"></span>
            <span class="activity-actor">${escapeHtml(item.name)}</span> ${actionToRussian(item.action)}${targetHtml}${detailHtml}
            <span class="activity-time">${formatRelativeTime(item.ts)}</span>
          </div>
        `;
      })
      .join('');
  }
}

// ============================================================================
// View Mode, Tabs, Formatting & Modals
// ============================================================================
function setViewMode(mode) {
  state.viewMode = mode;
  el.editorPane.classList.toggle('hidden', mode === 'preview' || mode === 'graph');
  el.previewPane.classList.toggle('hidden', mode === 'edit' || mode === 'graph');
  el.fullGraphPane.classList.toggle('hidden', mode !== 'graph');
  el.formattingToolbar.classList.toggle('hidden', mode === 'preview' || mode === 'graph');

  document.querySelectorAll('.mode-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.mode === mode);
  });

  setTimeout(() => graph?.resize(), 30);
}

function setRightTab(tab) {
  state.rightTab = tab;
  el.tabLiveBtn.classList.toggle('active', tab === 'live');
  el.tabLinksBtn.classList.toggle('active', tab === 'links');
  el.rightTabLive.classList.toggle('hidden', tab !== 'live');
  el.rightTabLinks.classList.toggle('hidden', tab !== 'links');
}

function toggleLeftSidebar() {
  if (window.innerWidth < 1024) {
    const open = el.leftSidebar.classList.toggle('mobile-open');
    el.rightSidebar.classList.remove('mobile-open');
    el.mobileOverlay.classList.toggle('hidden', !open);
  } else {
    el.leftSidebar.classList.toggle('collapsed-desktop');
    setTimeout(() => graph?.resize(), 40);
  }
}

function toggleRightSidebar(forceOpen = false) {
  if (window.innerWidth < 1024) {
    const open = forceOpen ? true : !el.rightSidebar.classList.contains('mobile-open');
    el.rightSidebar.classList.toggle('mobile-open', open);
    el.leftSidebar.classList.remove('mobile-open');
    el.mobileOverlay.classList.toggle('hidden', !open);
    if (open) setTimeout(() => graph?.resize(), 200);
  } else {
    if (forceOpen) {
      el.rightSidebar.classList.remove('collapsed-desktop');
    } else {
      el.rightSidebar.classList.toggle('collapsed-desktop');
    }
    setTimeout(() => graph?.resize(), 40);
  }
}

function closeMobileSidebars() {
  el.leftSidebar.classList.remove('mobile-open');
  el.rightSidebar.classList.remove('mobile-open');
  el.mobileOverlay.classList.add('hidden');
}

function insertWrap(before, after) {
  const ed = el.markdownEditor;
  const start = ed.selectionStart;
  const end = ed.selectionEnd;
  const sel = ed.value.slice(start, end) || 'текст';
  ed.setRangeText(before + sel + after, start, end, 'select');
  ed.focus();
  onEditorInput();
}

function insertLinePrefix(prefix) {
  const ed = el.markdownEditor;
  const start = ed.selectionStart;
  const lineStart = ed.value.lastIndexOf('\n', start - 1) + 1;
  ed.setRangeText(prefix, lineStart, lineStart, 'end');
  ed.focus();
  onEditorInput();
}

function onEditorInput() {
  const note = getActiveNote();
  if (!note) return;
  note.content = el.markdownEditor.value;
  note.updatedAt = Date.now();
  note.updatedBy = state.user?.name || '';

  state.isTyping = true;
  clearTimeout(state.typingTimer);
  state.typingTimer = setTimeout(() => {
    state.isTyping = false;
  }, 2200);

  renderPreviewAndLinks();
  renderStatusBar();
  renderTags();
  graph?.sync(state.notes, note, state.onlineUsers);
  scheduleSave('edited');
}

function toggleCheckbox(lineIndex) {
  const note = getActiveNote();
  if (!note) return;
  const lines = note.content.replace(/\r\n/g, '\n').split('\n');
  if (lines[lineIndex] === undefined) return;
  if (/\[ \]/.test(lines[lineIndex])) {
    lines[lineIndex] = lines[lineIndex].replace('[ ]', '[x]');
  } else if (/\[[xX]\]/.test(lines[lineIndex])) {
    lines[lineIndex] = lines[lineIndex].replace(/\[[xX]\]/, '[ ]');
  }
  note.content = lines.join('\n');
  note.updatedAt = Date.now();
  el.markdownEditor.value = note.content;
  renderPreviewAndLinks();
  renderStatusBar();
  scheduleSave('toggled_task');
}

// Modals
function openConfirm(title, message, onOk) {
  el.confirmTitle.textContent = title;
  el.confirmMessage.textContent = message;
  confirmCallback = onOk;
  el.confirmModal.classList.remove('hidden');
}

function closeConfirm() {
  el.confirmModal.classList.add('hidden');
  confirmCallback = null;
}

function openNewNoteModal() {
  const folders = Array.from(new Set(state.notes.map((n) => n.folder).filter(Boolean))).sort();
  el.folderSuggestions.innerHTML = folders.map((f) => `<option value="${escapeHtml(f)}"></option>`).join('');
  el.newNoteTitleInput.value = '';
  el.newNoteFolderInput.value = getActiveNote()?.folder || 'Spirebound';
  el.newNoteModal.classList.remove('hidden');
  el.newNoteTitleInput.focus();
}

function openQuickSwitcher() {
  el.quickSwitcherInput.value = '';
  state.switcherIndex = 0;
  renderQuickSwitcher();
  el.quickSwitcherModal.classList.remove('hidden');
  el.quickSwitcherInput.focus();
}

function renderQuickSwitcher() {
  const q = el.quickSwitcherInput.value.trim().toLowerCase();
  const matches = state.notes.filter(
    (n) =>
      !q ||
      (n.title || '').toLowerCase().includes(q) ||
      (n.folder || '').toLowerCase().includes(q)
  );
  state.switcherIndex = Math.min(state.switcherIndex, Math.max(0, matches.length - 1));
  if (matches.length === 0) {
    el.quickSwitcherList.innerHTML = '<div class="empty-muted" style="padding:14px">Ничего не найдено</div>';
    return;
  }
  el.quickSwitcherList.innerHTML = matches
    .map(
      (n, idx) => `
        <button type="button" class="switcher-item ${idx === state.switcherIndex ? 'selected' : ''}" data-note-id="${escapeHtml(n.id)}">
          <span>${escapeHtml(n.title)}</span>
          <span class="switcher-folder">${escapeHtml(n.folder || 'Корень')}</span>
        </button>
      `
    )
    .join('');
}

// ============================================================================
// Event Listeners
// ============================================================================
el.toggleLeftBtn.addEventListener('click', toggleLeftSidebar);
el.toggleRightBtn.addEventListener('click', () => toggleRightSidebar(false));
el.mobileOverlay.addEventListener('click', closeMobileSidebars);

el.onlineStripBtn.addEventListener('click', () => {
  setRightTab('live');
  toggleRightSidebar(true);
});

el.tabLiveBtn.addEventListener('click', () => setRightTab('live'));
el.tabLinksBtn.addEventListener('click', () => setRightTab('links'));

document.querySelectorAll('.mode-btn').forEach((btn) => {
  btn.addEventListener('click', () => setViewMode(btn.dataset.mode));
});

el.formattingToolbar.querySelectorAll('[data-wrap-before]').forEach((btn) => {
  btn.addEventListener('click', () => insertWrap(btn.dataset.wrapBefore, btn.dataset.wrapAfter));
});
el.formattingToolbar.querySelectorAll('[data-prefix]').forEach((btn) => {
  btn.addEventListener('click', () => insertLinePrefix(btn.dataset.prefix));
});
el.insertTableBtn.addEventListener('click', () => {
  insertWrap('\n| Колонка 1 | Колонка 2 |\n| :--- | :--- |\n| ', ' | Значение |\n');
});
el.quickSwitcherBtn.addEventListener('click', openQuickSwitcher);

el.markdownEditor.addEventListener('input', onEditorInput);
el.markdownEditor.addEventListener('keydown', (e) => {
  if (e.key === 'Tab') {
    e.preventDefault();
    const start = el.markdownEditor.selectionStart;
    el.markdownEditor.setRangeText('  ', start, el.markdownEditor.selectionEnd, 'end');
    onEditorInput();
  }
});

el.noteTitleInput.addEventListener('input', () => {
  const note = getActiveNote();
  if (!note) return;
  note.title = el.noteTitleInput.value;
  note.updatedAt = Date.now();
  renderFolderTree();
  renderPreviewAndLinks();
  graph?.sync(state.notes, note, state.onlineUsers);
  scheduleSave('renamed');
});

el.noteFolderInput.addEventListener('input', () => {
  const note = getActiveNote();
  if (!note) return;
  note.folder = el.noteFolderInput.value.trim().replace(/^\/+|\/+$/g, '');
  note.updatedAt = Date.now();
  renderFolderTree();
  scheduleSave('edited');
});

el.searchInput.addEventListener('input', () => {
  state.searchQuery = el.searchInput.value;
  el.clearSearchBtn.classList.toggle('hidden', !state.searchQuery);
  renderFolderTree();
});
el.clearSearchBtn.addEventListener('click', () => {
  state.searchQuery = '';
  el.searchInput.value = '';
  el.clearSearchBtn.classList.add('hidden');
  renderFolderTree();
});
el.clearTagFilterBtn.addEventListener('click', () => setTagFilter(null));

el.collapseFoldersBtn.addEventListener('click', () => {
  const allFolders = new Set();
  for (const n of state.notes) {
    const parts = (n.folder || '').split('/').filter(Boolean);
    let p = '';
    for (const part of parts) {
      p = p ? `${p}/${part}` : part;
      allFolders.add(p);
    }
  }
  if (state.collapsedFolders.size > 0) {
    state.collapsedFolders.clear();
  } else {
    state.collapsedFolders = allFolders;
  }
  renderFolderTree();
});

// Delegated clicks inside Folder Tree
el.folderTree.addEventListener('click', (e) => {
  const delBtn = e.target.closest('[data-delete-id]');
  if (delBtn) {
    e.stopPropagation();
    askDeleteNote(delBtn.dataset.deleteId);
    return;
  }
  const folderBtn = e.target.closest('[data-folder-path]');
  if (folderBtn) {
    const p = folderBtn.dataset.folderPath;
    if (state.collapsedFolders.has(p)) state.collapsedFolders.delete(p);
    else state.collapsedFolders.add(p);
    renderFolderTree();
    return;
  }
  const noteRow = e.target.closest('[data-note-id]');
  if (noteRow) {
    selectNote(noteRow.dataset.noteId);
  }
});

// Delegated clicks inside Tags, Preview, Backlinks, Outline, Presence, Activity
el.tagsList.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-tag]');
  if (btn) setTagFilter(btn.dataset.tag);
});

el.markdownPreview.addEventListener('click', (e) => {
  const wl = e.target.closest('[data-wikilink]');
  if (wl) {
    e.preventDefault();
    openOrCreateNoteByTitle(wl.dataset.wikilink);
    return;
  }
  const tag = e.target.closest('[data-tag]');
  if (tag) {
    setTagFilter(tag.dataset.tag);
  }
});

el.markdownPreview.addEventListener('change', (e) => {
  if (e.target.classList.contains('md-checkbox')) {
    toggleCheckbox(Number(e.target.dataset.line));
  }
});

el.backlinksList.addEventListener('click', (e) => {
  const card = e.target.closest('[data-note-id]');
  if (card && card.dataset.noteId) selectNote(card.dataset.noteId);
});

el.outlineList.addEventListener('click', (e) => {
  const item = e.target.closest('[data-heading-id]');
  if (!item) return;
  const target = document.getElementById(item.dataset.headingId);
  if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
});

el.onlineUsersList.addEventListener('click', (e) => {
  const row = e.target.closest('[data-note-id]');
  if (row && row.dataset.noteId) selectNote(row.dataset.noteId);
});

el.activityFeed.addEventListener('click', (e) => {
  const item = e.target.closest('[data-note-id]');
  if (item && item.dataset.noteId) selectNote(item.dataset.noteId);
});

// New note modal
el.newNoteBtn.addEventListener('click', openNewNoteModal);
el.cancelNewNoteBtn.addEventListener('click', () => el.newNoteModal.classList.add('hidden'));
el.newNoteModal.addEventListener('click', (e) => {
  if (e.target === el.newNoteModal) el.newNoteModal.classList.add('hidden');
});
el.newNoteForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const title = el.newNoteTitleInput.value.trim();
  const folder = el.newNoteFolderInput.value.trim();
  if (!title) return;
  el.newNoteModal.classList.add('hidden');
  await createNoteImmediate(title, folder);
});

// Quick switcher events
el.quickSwitcherModal.addEventListener('click', (e) => {
  if (e.target === el.quickSwitcherModal) el.quickSwitcherModal.classList.add('hidden');
});
el.quickSwitcherInput.addEventListener('input', () => {
  state.switcherIndex = 0;
  renderQuickSwitcher();
});
el.quickSwitcherInput.addEventListener('keydown', (e) => {
  const items = Array.from(el.quickSwitcherList.querySelectorAll('.switcher-item'));
  if (e.key === 'Escape') {
    el.quickSwitcherModal.classList.add('hidden');
  } else if (e.key === 'ArrowDown' && items.length) {
    e.preventDefault();
    state.switcherIndex = (state.switcherIndex + 1) % items.length;
    renderQuickSwitcher();
  } else if (e.key === 'ArrowUp' && items.length) {
    e.preventDefault();
    state.switcherIndex = (state.switcherIndex - 1 + items.length) % items.length;
    renderQuickSwitcher();
  } else if (e.key === 'Enter' && items[state.switcherIndex]) {
    e.preventDefault();
    const id = items[state.switcherIndex].dataset.noteId;
    el.quickSwitcherModal.classList.add('hidden');
    selectNote(id);
  }
});
el.quickSwitcherList.addEventListener('click', (e) => {
  const item = e.target.closest('.switcher-item');
  if (!item) return;
  el.quickSwitcherModal.classList.add('hidden');
  selectNote(item.dataset.noteId);
});

// Confirm modal
el.confirmCancelBtn.addEventListener('click', closeConfirm);
el.confirmOkBtn.addEventListener('click', () => {
  const cb = confirmCallback;
  closeConfirm();
  if (cb) cb();
});

// Storage info modal
el.storageBadgeBtn.addEventListener('click', () => {
  if (state.storageMode === 'cloud-redis') {
    el.storageInfoSummary.textContent =
      'Подключено постоянное облачное хранилище Upstash Redis! Все заметки, участники онлайн и лента действий синхронизируются между всеми устройствами в реальном времени.';
  } else if (state.storageMode === 'local-file') {
    el.storageInfoSummary.textContent =
      'Запущен локальный dev-сервер — изменения сохраняются в файл .local-vault-state.json и синхронизируются между всеми открытыми вкладками/браузерами на этом ПК.';
  } else {
    el.storageInfoSummary.textContent =
      'Сейчас приложение работает на Vercel без подключённой базы данных (во временной памяти функции). При перезапуске серверного контейнера правки могут сброситься.';
  }
  el.storageInfoModal.classList.remove('hidden');
});
el.closeStorageInfoBtn.addEventListener('click', () => el.storageInfoModal.classList.add('hidden'));
el.storageInfoModal.addEventListener('click', (e) => {
  if (e.target === el.storageInfoModal) el.storageInfoModal.classList.add('hidden');
});

// Graph controls
el.miniGraphResetBtn.addEventListener('click', () => graph?.resetView());
el.miniGraphExpandBtn.addEventListener('click', () => setViewMode('graph'));
el.graphZoomInBtn.addEventListener('click', () => graph?.zoom(1.2));
el.graphZoomOutBtn.addEventListener('click', () => graph?.zoom(0.82));
el.graphResetBtn.addEventListener('click', () => graph?.resetView());

// Export / Import / Reset
el.exportJsonBtn.addEventListener('click', () => {
  const blob = new Blob([JSON.stringify(state.notes, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `spirebound-vault-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
  showToast('Хранилище экспортировано в JSON');
});

el.exportMdBtn.addEventListener('click', () => {
  const note = getActiveNote();
  if (!note) return;
  const blob = new Blob([note.content], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${note.title || 'note'}.md`;
  a.click();
  URL.revokeObjectURL(url);
  showToast(`Скачан файл ${note.title}.md`);
});

el.importJsonBtn.addEventListener('click', () => el.importFileInput.click());
el.importFileInput.addEventListener('change', (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = async (ev) => {
    try {
      const parsed = JSON.parse(ev.target.result);
      const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed.notes) ? parsed.notes : null;
      if (!list || list.length === 0) {
        showToast('Неверный формат JSON');
        return;
      }
      const res = await api.importVault(list);
      state.notes = res.notes;
      state.version = res.version;
      state.activity = res.activity || state.activity;
      state.activeNoteId = state.notes[0]?.id || null;
      renderAll(false);
      showToast(`Импортировано заметок: ${state.notes.length}`);
      broadcastChannel?.postMessage({ type: 'PING_SYNC' });
    } catch (err) {
      showToast(err.message || 'Ошибка импорта JSON');
    }
  };
  reader.readAsText(file);
  e.target.value = '';
});

el.resetVaultBtn.addEventListener('click', () => {
  openConfirm(
    'Сбросить базу к Spirebound?',
    'Все текущие заметки в веб-версии будут заменены исходными заметками Spirebound.',
    async () => {
      try {
        const res = await api.resetVault();
        state.notes = res.notes;
        state.version = res.version;
        state.activity = res.activity || state.activity;
        state.activeNoteId = state.notes[0]?.id || null;
        renderAll(false);
        showToast('База Spirebound восстановлена');
        broadcastChannel?.postMessage({ type: 'PING_SYNC' });
      } catch (err) {
        showToast(err.message || 'Ошибка сброса');
      }
    }
  );
});

// Global shortcuts
window.addEventListener('keydown', (e) => {
  if (!state.user) return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    openQuickSwitcher();
  } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
    e.preventDefault();
    flushPendingSave('edited');
    showToast('Сохранено');
  } else if (e.key === 'Escape') {
    el.quickSwitcherModal.classList.add('hidden');
    el.newNoteModal.classList.add('hidden');
    el.storageInfoModal.classList.add('hidden');
    closeConfirm();
  }
});

window.addEventListener('resize', () => graph?.resize());

// Start
initAuth();
