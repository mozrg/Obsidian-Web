import { api } from './api.js';
import {
  addChildBlockInside,
  deleteBlockByPath,
  escapeHtml,
  extractBlockFromParent,
  extractHeadings,
  extractTags,
  extractWikilinks,
  flattenBlockTree,
  getBlockPreviewLabel,
  getNodeByPath,
  moveBlockByPath,
  parseBlockTree,
  renderBlockHtml,
  renderInline,
  renderMarkdown,
  replaceBlockInContent,
  toggleContainerFold
} from './markdown.js';
import { KnowledgeGraph } from './graph.js';
import { showNote, flashLine, cursorLine, toolbarTarget, editorView } from './livepreview.js';
import { toggleWrap, setPrefix } from './tools.js';
import './tooltips.js';
import { flyBack, flip } from './dnd.js';
import { makeLive } from './morph.js';
import { treeMenu } from './ctxmenu.js';
import { merge3 } from './merge.js';
import { findPlace } from './findplace.js';
import { renameFolder, deleteFolder, renderRecent } from './workspace.js';

const PREF_NAME_KEY = 'spirebound_user_name';
const PREF_COLOR_KEY = 'spirebound_user_color';
const VAULT_CACHE_KEY = 'spirebound_vault_cache_v3';
const SESSION_AI_KEY = 'spirebound_session_gemini_key';
const SESSION_OPENCODE_KEY = 'spirebound_session_opencode_key';
const AI_CHAT_STORAGE_KEY = 'spirebound_ai_chat_history_v1';
const AI_PREFS_STORAGE_KEY = 'spirebound_ai_prefs_v2';
const SYNC_ACTIVE_MS = 650;
const SYNC_IDLE_MS = 2400;
const SAVE_DEBOUNCE_MS = 180;

const state = {
  user: null,
  colors: ['#a855f7', '#f59e0b', '#10b981', '#38bdf8', '#f43f5e', '#ec4899', '#14b8a6', '#eab308'],
  selectedColor: localStorage.getItem(PREF_COLOR_KEY) || '#f59e0b',
  notes: [],
  version: 0,
  resetEpoch: 1,
  storageMode: 'local-file',
  activeNoteId: null,
  onlineUsers: [],
  activity: [],
  searchQuery: '',
  tagFilter: null,
  viewMode: 'live', // 'live' | 'source' | 'read' | 'graph'
  rightTab: 'live',
  collapsedFolders: new Set(),
  blockTree: [],
  flatBlocks: [],
  editingBlockPath: null,
  editingBlockInitialRaw: null,
  editSessionBaseContent: null,
  editSessionBaseTitle: null,
  activeInlineTextarea: null,
  highlightedBlockPath: null,
  suppressClickUntil: 0,
  inspectedActivity: null,
  historyByNote: new Map(),
  lastHistoryPushTs: 0,
  lastUserActiveTs: Date.now(),
  isTyping: false,
  typingTimer: null,
  dirtyNoteId: null,
  pendingLogActivity: false,
  saveInFlight: 0,
  opSeq: 0,
  lastMutationSeq: 0,
  saveTimer: null,
  syncTimer: null,
  inFlightSync: false,
  switcherIndex: 0,
  aiConfigured: false,
  aiOpencodeConfigured: false,
  aiTab: 'chat',
  aiTextModel: 'gemini-3.5-flash-lite',
  aiImageModel: 'gemini-nano-banana-2.1',
  aiContextScope: 'all', // 'all' | 'note' | 'none'
  aiIncludePrompts: true,
  aiIncludeUnsaved: true,
  aiAllowEdits: true,
  aiContextVaultVersion: null,
  aiContextKey: '',
  aiChatSessionId: '',
  aiAspectRatio: '1:1',
  aiMessages: [],
  aiInteractionId: null,
  aiStreaming: false,
  aiAbortController: null,
  aiArtGallery: []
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
  changeInspector: document.getElementById('changeInspector'),

  formattingToolbar: document.getElementById('formattingToolbar'),
  undoBtn: document.getElementById('undoBtn'),
  redoBtn: document.getElementById('redoBtn'),
  insertTableBtn: document.getElementById('insertTableBtn'),
  aiStudioBtn: document.getElementById('aiStudioBtn'),
  shortcutsBtn: document.getElementById('shortcutsBtn'),
  quickSwitcherBtn: document.getElementById('quickSwitcherBtn'),

  liveDocPane: document.getElementById('liveDocPane'),
  liveBlocksContainer: document.getElementById('liveBlocksContainer'),
  appendBlockArea: document.getElementById('appendBlockArea'),
  sourcePane: document.getElementById('sourcePane'),
  markdownEditor: document.getElementById('markdownEditor'),
  readPane: document.getElementById('readPane'),
  readPreview: document.getElementById('readPreview'),
  fullGraphPane: document.getElementById('fullGraphPane'),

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

  shortcutsModal: document.getElementById('shortcutsModal'),
  closeShortcutsBtn: document.getElementById('closeShortcutsBtn'),

  aiDrawer: document.getElementById('aiDrawer'),
  closeAiDrawerBtn: document.getElementById('closeAiDrawerBtn'),
  aiNewChatBtn: document.getElementById('aiNewChatBtn'),
  aiWideToggleBtn: document.getElementById('aiWideToggleBtn'),
  aiModelDropdown: document.getElementById('aiModelDropdown'),
  aiModelDropdownBtn: document.getElementById('aiModelDropdownBtn'),
  aiModelTriggerIcon: document.getElementById('aiModelTriggerIcon'),
  aiModelTriggerLabel: document.getElementById('aiModelTriggerLabel'),
  aiModelMenu: document.getElementById('aiModelMenu'),
  aiKeyBanner: document.getElementById('aiKeyBanner'),
  aiKeyBannerText: document.getElementById('aiKeyBannerText'),
  aiSessionKeyInput: document.getElementById('aiSessionKeyInput'),
  saveSessionKeyBtn: document.getElementById('saveSessionKeyBtn'),
  aiTabChat: document.getElementById('aiTabChat'),
  aiTabImage: document.getElementById('aiTabImage'),
  aiChatMessages: document.getElementById('aiChatMessages'),
  aiContextDropdown: document.getElementById('aiContextDropdown'),
  aiContextDropdownBtn: document.getElementById('aiContextDropdownBtn'),
  aiContextTriggerIcon: document.getElementById('aiContextTriggerIcon'),
  aiContextTriggerLabel: document.getElementById('aiContextTriggerLabel'),
  aiContextCountBadge: document.getElementById('aiContextCountBadge'),
  aiContextMenu: document.getElementById('aiContextMenu'),
  aiContextStats: document.getElementById('aiContextStats'),
  aiContextNoteName: document.getElementById('aiContextNoteName'),
  aiContextOptionsGroup: document.getElementById('aiContextOptionsGroup'),
  aiIncludePromptsCheck: document.getElementById('aiIncludePromptsCheck'),
  aiIncludeUnsavedCheck: document.getElementById('aiIncludeUnsavedCheck'),
  aiAllowEditsCheck: document.getElementById('aiAllowEditsCheck'),
  aiChatInput: document.getElementById('aiChatInput'),
  aiChatSendBtn: document.getElementById('aiChatSendBtn'),
  aiChatStopBtn: document.getElementById('aiChatStopBtn'),
  aiImagePromptInput: document.getElementById('aiImagePromptInput'),
  aiImageModelDropdown: document.getElementById('aiImageModelDropdown'),
  aiImageModelDropdownBtn: document.getElementById('aiImageModelDropdownBtn'),
  aiImageModelTriggerLabel: document.getElementById('aiImageModelTriggerLabel'),
  aiImageModelMenu: document.getElementById('aiImageModelMenu'),
  aiImageGenBtn: document.getElementById('aiImageGenBtn'),
  aiImageError: document.getElementById('aiImageError'),
  aiArtGallery: document.getElementById('aiArtGallery'),

  toast: document.getElementById('toast')
};

makeLive(el.folderTree, el.tagsList, el.onlineAvatars, el.collabBanner, el.onlineUsersList, el.activityFeed);

// ============================================================================
// Helpers
// ============================================================================
function persistLocalCache() {
  try {
    localStorage.setItem(
      VAULT_CACHE_KEY,
      JSON.stringify({
        version: state.version,
        resetEpoch: state.resetEpoch,
        notes: state.notes
      })
    );
  } catch {
    // ignore storage quota errors
  }
}

function readLocalCache() {
  try {
    const raw = localStorage.getItem(VAULT_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && Array.isArray(parsed.notes) && parsed.notes.length > 0) {
      return parsed;
    }
  } catch {
    // ignore
  }
  return null;
}

// ============================================================================
// Per-Note Undo / Redo History Engine
// ============================================================================
const MAX_HISTORY_STEPS = 80;

function getNoteHistory(noteId) {
  if (!state.historyByNote.has(noteId)) {
    state.historyByNote.set(noteId, { undo: [], redo: [] });
  }
  return state.historyByNote.get(noteId);
}

function makeSnapshot(note) {
  return {
    title: note.title,
    folder: note.folder || '',
    content: note.content,
    cursorLine: getCursorLine()
  };
}

function snapshotsEqual(a, b) {
  return a && b && a.title === b.title && a.folder === b.folder && a.content === b.content;
}

const synced = new Map(); // версия заметки, от которой начаты несохранённые правки

function pushUndoSnapshot(note, force = false) {
  if (!note) return;
  if (!synced.has(note.id)) synced.set(note.id, note.content);
  const now = Date.now();
  if (!force && now - state.lastHistoryPushTs < 1200) return;

  const hist = getNoteHistory(note.id);
  const snap = makeSnapshot(note);
  const top = hist.undo[hist.undo.length - 1];
  if (snapshotsEqual(top, snap)) return;

  hist.undo.push(snap);
  if (hist.undo.length > MAX_HISTORY_STEPS) hist.undo.shift();
  hist.redo.length = 0;
  state.lastHistoryPushTs = now;
  updateUndoRedoButtons();
}

function updateUndoRedoButtons() {
  const note = getActiveNote();
  if (!note) {
    el.undoBtn.disabled = true;
    el.redoBtn.disabled = true;
    return;
  }
  const hist = getNoteHistory(note.id);
  el.undoBtn.disabled = hist.undo.length === 0;
  el.redoBtn.disabled = hist.redo.length === 0;
}

function applyHistorySnapshot(note, targetSnap, label) {
  const prevContent = note.content;
  state.editingBlockPath = null;
  state.editingBlockInitialRaw = null;
  state.activeInlineTextarea = null;

  note.title = targetSnap.title;
  note.folder = targetSnap.folder;
  note.content = targetSnap.content;
  note.updatedAt = Date.now();
  note.updatedBy = state.user?.name || '';

  const oldLines = (prevContent || '').split('\n');
  const newLines = (note.content || '').split('\n');
  let diffLine = targetSnap.cursorLine || 1;
  const minL = Math.min(oldLines.length, newLines.length);
  for (let i = 0; i < minL; i++) {
    if (oldLines[i] !== newLines[i]) {
      diffLine = i + 1;
      break;
    }
  }

  renderAll(false);
  updateUndoRedoButtons();
  state.dirtyNoteId = note.id;
  flushPendingSave('edited', {
    logActivity: true,
    diffBaseContent: prevContent,
    diffBaseTitle: note.title
  });
  showToast(label);

  if (state.viewMode === 'live') {
    const path = findBlockPathForLine(diffLine);
    if (path) {
      flashAndScrollBlock(path);
    }
  }
}

function performUndo() {
  const note = getActiveNote();
  if (!note) return;
  const hist = getNoteHistory(note.id);
  const currentSnap = makeSnapshot(note);
  while (hist.undo.length > 0 && snapshotsEqual(hist.undo[hist.undo.length - 1], currentSnap)) {
    hist.undo.pop();
  }
  if (hist.undo.length === 0) {
    updateUndoRedoButtons();
    showToast('Нечего отменять');
    return;
  }
  const prevSnap = hist.undo.pop();
  hist.redo.push(currentSnap);
  applyHistorySnapshot(note, prevSnap, 'Отменено (Ctrl+Z)');
}

function performRedo() {
  const note = getActiveNote();
  if (!note) return;
  const hist = getNoteHistory(note.id);
  if (hist.redo.length === 0) {
    showToast('Нечего повторять');
    return;
  }
  const currentSnap = makeSnapshot(note);
  const nextSnap = hist.redo.pop();
  hist.undo.push(currentSnap);
  applyHistorySnapshot(note, nextSnap, 'Повторено (Ctrl+Y)');
}

function getActiveNote() {
  return state.notes.find((n) => n.id === state.activeNoteId) || null;
}

function getCursorLine() {
  if (state.viewMode === 'source' && el.markdownEditor) {
    const pos = el.markdownEditor.selectionStart || 0;
    return el.markdownEditor.value.slice(0, pos).split('\n').length;
  }
  if (state.viewMode === 'live') return cursorLine();
  if (state.editingBlockPath !== null) {
    const blk = getNodeByPath(state.blockTree, state.editingBlockPath);
    if (blk) {
      const ta = state.activeInlineTextarea;
      if (ta) {
        const relLines = ta.value.slice(0, ta.selectionStart || 0).split('\n').length - 1;
        return blk.startLine + 1 + relLines;
      }
      return blk.startLine + 1;
    }
  }
  return 1;
}

function autoSizeTextarea(ta) {
  if (!ta) return;
  ta.style.height = 'auto';
  ta.style.height = Math.max(28, ta.scrollHeight) + 'px';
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
    state.version = Number(data.version || 1);
    state.resetEpoch = Number(data.resetEpoch || 1);
    state.onlineUsers = data.onlineUsers || [];
    state.activity = data.activity || [];
    state.storageMode = data.storageMode || state.storageMode;

    // In ephemeral Vercel memory mode (before Upstash Redis is attached),
    // restore local cache if a cold serverless restart reset the container back to seed v1.
    if (state.storageMode === 'ephemeral-memory') {
      const cached = readLocalCache();
      const cacheIsNewer =
        cached &&
        (Number(cached.resetEpoch || 1) > state.resetEpoch ||
          (Number(cached.resetEpoch || 1) === state.resetEpoch &&
            Number(cached.version || 0) > state.version));
      if (cacheIsNewer) {
        state.notes = cached.notes;
        state.version = Number(cached.version);
        state.resetEpoch = Number(cached.resetEpoch || 1);
        api
          .hydrateVault({
            notes: state.notes,
            version: state.version,
            resetEpoch: state.resetEpoch
          })
          .catch(() => {});
      }
    }
    persistLocalCache();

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
  clearTimeout(state.syncTimer);
  runSyncNow();
}

function scheduleNextSyncTick() {
  clearTimeout(state.syncTimer);
  if (!state.user || document.hidden) return;
  const hasPeers = (state.onlineUsers || []).length > 1;
  const recentlyActive = Date.now() - state.lastUserActiveTs < 30_000;
  const delay = hasPeers || recentlyActive || state.isTyping ? SYNC_ACTIVE_MS : SYNC_IDLE_MS;
  state.syncTimer = setTimeout(runSyncNow, delay);
}

async function runSyncNow() {
  if (!state.user || state.inFlightSync) return;
  clearTimeout(state.syncTimer);
  state.inFlightSync = true;
  const seqAtStart = state.opSeq;
  try {
    const active = getActiveNote();
    const res = await api.sync({
      clientVersion: state.version,
      clientEpoch: state.resetEpoch,
      noteId: active?.id || null,
      noteTitle: active?.title || '',
      isTyping: state.isTyping,
      cursorLine: getCursorLine()
    });

    state.onlineUsers = res.onlineUsers || [];
    state.activity = res.activity || [];
    state.storageMode = res.storageMode || state.storageMode;
    renderStorageModeBadge();

    if (res.needsHydration && state.notes.length > 0 && state.saveInFlight === 0) {
      await api
        .hydrateVault({
          notes: state.notes,
          version: state.version,
          resetEpoch: state.resetEpoch
        })
        .catch(() => {});
    } else if (res.changed && Array.isArray(res.notes)) {
      if (state.saveInFlight === 0 && seqAtStart >= state.lastMutationSeq) {
        applyRemoteNotes(res.notes, Number(res.version || 0), Number(res.resetEpoch || 1));
      }
    } else if (state.viewMode === 'live' && state.editingBlockPath === null) {
      updateLivePeerHighlights();
    }

    renderPresenceAndActivity();
    renderFolderTree();
    graph?.sync(state.notes, getActiveNote(), state.onlineUsers);
  } catch (err) {
    if (err.status === 401) {
      clearTimeout(state.syncTimer);
      el.appShell.classList.add('hidden');
      el.authGate.classList.remove('hidden');
      showToast('Сессия истекла, введите код доступа снова');
    } else {
      setSyncState('warn', 'Переподключение...');
    }
  } finally {
    state.inFlightSync = false;
    scheduleNextSyncTick();
  }
}

function applyRemoteNotes(remoteNotes, remoteVersion, remoteEpoch) {
  const isNewerEpoch = remoteEpoch > state.resetEpoch;
  const isNewerVersion = remoteEpoch === state.resetEpoch && remoteVersion > state.version;
  if (!isNewerEpoch && !isNewerVersion) {
    return; // NEVER revert to an older server version!
  }

  const localMap = new Map(state.notes.map((n) => [n.id, n]));
  const merged = remoteNotes.map((rn) => {
    const local = localMap.get(rn.id);
    if (!isNewerEpoch && local) {
      // Never clobber the note we currently have unsaved edits on
      if (state.dirtyNoteId === rn.id) {
        if (synced.has(rn.id)) {
          local.content = merge3(synced.get(rn.id), local.content, rn.content);
          synced.set(rn.id, rn.content);
        }
        return local;
      }
      // Keep local note if it has a strictly higher confirmed revision
      if ((local.revision || 0) > (rn.revision || 0)) {
        return local;
      }
    }
    return rn;
  });

  // Preserve any dirty local note that may not yet exist on a stale cold instance
  if (!isNewerEpoch && state.dirtyNoteId && !merged.some((n) => n.id === state.dirtyNoteId)) {
    const localDirty = localMap.get(state.dirtyNoteId);
    if (localDirty) merged.unshift(localDirty);
  }

  state.notes = merged;
  state.version = remoteVersion;
  state.resetEpoch = remoteEpoch;
  persistLocalCache();

  if (!state.notes.find((n) => n.id === state.activeNoteId)) {
    state.activeNoteId = state.notes[0]?.id || null;
    state.editingBlockPath = null;
  }

  renderAll(true);
  setSyncState('ok', 'Обновлено в реальном времени');
}

// ============================================================================
// CRUD Operations
// ============================================================================
function selectNote(id, { preserveInspector = false } = {}) {
  commitActiveBlockIfNeeded();
  if (state.dirtyNoteId && state.dirtyNoteId !== id) {
    flushPendingSave();
  }
  state.activeNoteId = id;
  state.editingBlockPath = null;
  state.editingBlockInitialRaw = null;
  state.activeInlineTextarea = null;
  if (!preserveInspector) {
    state.highlightedBlockPath = null;
    state.inspectedActivity = null;
    renderChangeInspector();
  }
  location.hash = encodeURIComponent(id);
  if (state.viewMode === 'graph') {
    setViewMode('live');
  }
  renderAll(false);
  updateUndoRedoButtons();
  if (!preserveInspector) {
    el.liveDocPane.scrollTop = 0;
    el.readPane.scrollTop = 0;
    el.sourcePane.scrollTop = 0;
  }
  closeMobileSidebars();
  runSyncNow();
}

function scheduleSave(actionType = 'edited', { logActivity = false } = {}) {
  const note = getActiveNote();
  if (!note) return;
  state.dirtyNoteId = note.id;
  if (logActivity) state.pendingLogActivity = true;
  state.lastUserActiveTs = Date.now();
  state.lastMutationSeq = ++state.opSeq;
  persistLocalCache();
  setSyncState('syncing', 'Сохранение...');
  clearTimeout(state.saveTimer);
  state.saveTimer = setTimeout(
    () => flushPendingSave(actionType, { logActivity: state.pendingLogActivity }),
    SAVE_DEBOUNCE_MS
  );
}

async function flushPendingSave(
  actionType = 'edited',
  { logActivity = false, diffBaseContent = null, diffBaseTitle = null } = {}
) {
  clearTimeout(state.saveTimer);
  const noteId = state.dirtyNoteId || (logActivity ? state.activeNoteId : null);
  if (!noteId) return;
  const note = state.notes.find((n) => n.id === noteId);
  if (!note) {
    state.dirtyNoteId = null;
    state.pendingLogActivity = false;
    return;
  }

  const shouldLog = Boolean(logActivity || state.pendingLogActivity);
  state.pendingLogActivity = false;

  const baseContent =
    diffBaseContent !== null ? diffBaseContent : state.editSessionBaseContent;
  const baseTitle =
    diffBaseTitle !== null ? diffBaseTitle : state.editSessionBaseTitle;

  const sentTitle = note.title;
  const sentFolder = note.folder;
  const sentContent = note.content;
  state.saveInFlight++;
  state.lastUserActiveTs = Date.now();
  state.lastMutationSeq = ++state.opSeq;

  try {
    const res = await api.updateNote({
      id: note.id,
      title: sentTitle,
      folder: sentFolder,
      content: sentContent,
      baseContent: synced.get(note.id),
      actionType,
      logActivity: shouldLog,
      diffBaseContent: shouldLog ? baseContent : null,
      diffBaseTitle: shouldLog ? baseTitle : null
    });

    if (shouldLog) {
      state.editSessionBaseContent = null;
      state.editSessionBaseTitle = null;
    }

    const userTypedMore =
      note.content !== sentContent ||
      note.title !== sentTitle ||
      note.folder !== sentFolder;

    state.version = Math.max(state.version, Number(res.version || state.version));
    state.resetEpoch = Math.max(state.resetEpoch, Number(res.resetEpoch || state.resetEpoch));
    state.activity = res.activity || state.activity;

    const theirs = res.note.content;
    if (userTypedMore) {
      note.content = merge3(sentContent, note.content, theirs);
      synced.set(noteId, theirs);
    } else synced.delete(noteId);
    if (theirs !== sentContent) requestAnimationFrame(() => renderActiveModeContent(true));

    if (!userTypedMore) {
      if (state.dirtyNoteId === noteId) state.dirtyNoteId = null;
      Object.assign(note, res.note);
      setSyncState('ok', 'Синхронизировано');
    } else {
      note.revision = res.note.revision;
      scheduleSave('edited', { logActivity: false });
    }

    persistLocalCache();
    renderStatusBar();
    renderPresenceAndActivity();
    broadcastChannel?.postMessage({ type: 'PING_SYNC' });
  } catch (err) {
    setSyncState('warn', 'Ошибка сохранения');
    showToast(err.message || 'Не удалось сохранить заметку');
  } finally {
    state.saveInFlight = Math.max(0, state.saveInFlight - 1);
    state.lastMutationSeq = ++state.opSeq;
  }
}

async function createNoteImmediate(title, folder = 'Spirebound', content) {
  state.saveInFlight++;
  state.lastMutationSeq = ++state.opSeq;
  try {
    commitActiveBlockIfNeeded();
    setSyncState('syncing', 'Создание...');
    const res = await api.createNote({ title, folder, content });
    state.notes.unshift(res.note);
    state.version = Math.max(state.version, Number(res.version || state.version));
    state.resetEpoch = Math.max(state.resetEpoch, Number(res.resetEpoch || state.resetEpoch));
    state.activity = res.activity || state.activity;
    state.onlineUsers = res.onlineUsers || state.onlineUsers;
    persistLocalCache();
    selectNote(res.note.id);
    showToast(`Создана заметка «${res.note.title}»`);
    setSyncState('ok', 'Синхронизировано');
    broadcastChannel?.postMessage({ type: 'PING_SYNC' });
  } catch (err) {
    showToast(err.message || 'Не удалось создать заметку');
  } finally {
    state.saveInFlight = Math.max(0, state.saveInFlight - 1);
    state.lastMutationSeq = ++state.opSeq;
  }
}

function showLine(line, term) {
  if (state.viewMode === 'live') return flashLine(line);
  if (state.viewMode === 'source') return scrollSourceEditorToLine(line);
  const word = term.toLowerCase().slice(0, Math.max(4, term.length - 1));
  const root = document.querySelector('.md-preview:not(.live-blocks)');
  const node = [...(root?.querySelectorAll('h1,h2,h3,h4,h5,h6,li,p,tr') || [])].find((n) => n.textContent.toLowerCase().includes(word));
  node?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  node?.animate([{ background: 'rgba(139,92,246,.3)' }, { background: 'transparent' }], 1600);
}

function openOrCreateNoteByTitle(title, term) {
  const place = term && findPlace(state.notes, title, term);
  if (place) {
    selectNote(place.note.id);
    if (place.line) requestAnimationFrame(() => showLine(place.line, term));
    return;
  }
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
        state.version = Math.max(state.version, Number(res.version || state.version));
        state.resetEpoch = Math.max(state.resetEpoch, Number(res.resetEpoch || state.resetEpoch));
        state.activity = res.activity || state.activity;
        state.lastMutationSeq = ++state.opSeq;
        persistLocalCache();
        if (state.activeNoteId === id) {
          state.activeNoteId = state.notes[0]?.id || null;
          state.editingBlockPath = null;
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
// ============================================================================
// Single-Pane Obsidian Live Preview — Recursive Nested Blocks & Drag-and-Drop
// ============================================================================
function getPeersOnActiveNote() {
  const active = getActiveNote();
  if (!active) return [];
  return (state.onlineUsers || []).filter(
    (u) => u.uid !== state.user?.uid && u.noteId === active.id
  );
}

function findPeersForBlock(block, peers) {
  return peers.filter((p) => {
    const line = p.cursorLine || 1;
    return line >= block.startLine + 1 && line <= block.endLine + 1;
  });
}

function renderActionCluster(block) {
  if (block.type === 'frontmatter') {
    return `
      <div class="block-actions">
        <button type="button" class="block-act-btn" data-edit-block="${escapeHtml(block.path)}" title="Редактировать свойства">✎</button>
      </div>
    `;
  }
  const unnestBtn =
    block.depth > 0
      ? `<button type="button" class="block-act-btn" data-unnest-block="${escapeHtml(block.path)}" title="Вынести блок наружу">↗</button>`
      : '';
  return `
    <div class="block-actions">
      <button type="button" class="block-act-btn nest" data-nest-block="${escapeHtml(block.path)}" title="Добавить вложенный блок внутрь">+ Внутрь</button>
      ${unnestBtn}
      <button type="button" class="block-act-btn" data-edit-block="${escapeHtml(block.path)}" title="Редактировать блок">✎</button>
      <button type="button" class="block-act-btn del" data-delete-block="${escapeHtml(block.path)}" title="Удалить блок">🗑</button>
    </div>
  `;
}

function renderBlockTreeNode(block, noteTitleSet, peers) {
  const isEditing = state.editingBlockPath === block.path;
  const isHighlighted = state.highlightedBlockPath === block.path;
  const isFm = block.type === 'frontmatter';

  // For containers, only show peer badge on container header if no child specifically owns that line
  const blockPeers = block.isContainer
    ? peers.filter((p) => (p.cursorLine || 1) === block.startLine + 1)
    : findPeersForBlock(block, peers);
  const primaryPeer = blockPeers[0] || null;
  const peerClass = primaryPeer ? ' has-peer' : '';
  const hlClass = isHighlighted ? ' diff-highlight' : '';
  const peerStyle = primaryPeer ? ` style="--peer-color:${escapeHtml(primaryPeer.color)}"` : '';
  const peerBadge = primaryPeer
    ? `<span class="block-peer-badge" style="background:${escapeHtml(primaryPeer.color)}">${escapeHtml(primaryPeer.name)}${primaryPeer.isTyping ? ' • печатает' : ''}</span>`
    : '';

  if (isEditing) {
    const kindClass =
      block.type === 'h1' || block.type === 'h2' || block.type === 'h3'
        ? `kind-${block.type}`
        : '';
    return `
      <div class="live-block editing${peerClass}" data-block-path="${escapeHtml(block.path)}"${peerStyle}>
        ${peerBadge}
        <textarea class="block-editor-textarea ${kindClass}" data-inline-editor="${escapeHtml(block.path)}" spellcheck="false">${escapeHtml(block.raw)}</textarea>
        <div class="block-editor-bar">
          <span>Esc / Ctrl+Enter — готово • Ctrl+Z отмена • Ctrl+B/I/L</span>
          <div class="block-editor-actions">
            ${!isFm ? `<button type="button" class="block-del-inline-btn" data-delete-block="${escapeHtml(block.path)}" title="Удалить блок (Ctrl+Shift+Backspace)">Удалить</button>` : ''}
            <button type="button" class="block-done-btn" data-finish-block="${escapeHtml(block.path)}">Готово</button>
          </div>
        </div>
      </div>
    `;
  }

  // Recursive nested Container Block (Block-in-Block!)
  if (block.isContainer) {
    const folded = block.fold === '-';
    const childCount = (block.children || []).length;
    const childrenHtml = folded
      ? ''
      : `
        <div class="container-children">
          ${(block.children || []).map((child) => renderBlockTreeNode(child, noteTitleSet, peers)).join('')}
          <button type="button" class="container-add-child-btn" data-nest-block="${escapeHtml(block.path)}">+ Добавить блок внутрь</button>
        </div>
      `;

    return `
      <div class="live-block is-container callout-${escapeHtml(block.calloutType)}${peerClass}${hlClass}" data-block-path="${escapeHtml(block.path)}" data-is-container="1"${peerStyle}>
        ${peerBadge}
        <div class="container-head">
          <button type="button" class="block-drag-handle" data-drag-handle="${escapeHtml(block.path)}" title="Зажмите и перетащите весь контейнер">⋮⋮</button>
          <button type="button" class="container-fold-btn" data-toggle-fold="${escapeHtml(block.path)}" title="${folded ? 'Развернуть' : 'Свернуть'}">${folded ? '▸' : '▾'}</button>
          <span class="container-title-text">${renderInline(block.title || block.calloutType.toUpperCase(), noteTitleSet)}</span>
          ${folded && childCount > 0 ? `<span class="container-count-pill">${childCount}</span>` : ''}
          ${renderActionCluster(block)}
        </div>
        ${childrenHtml}
      </div>
    `;
  }

  const rendered = renderBlockHtml(block, noteTitleSet);
  const handleHtml = isFm
    ? ''
    : `<button type="button" class="block-drag-handle" data-drag-handle="${escapeHtml(block.path)}" title="Зажмите и перетащите блок">⋮⋮</button>`;

  return `
    <div class="live-block${isFm ? ' is-frontmatter' : ''}${peerClass}${hlClass}" data-block-path="${escapeHtml(block.path)}"${peerStyle}>
      ${peerBadge}
      ${handleHtml}
      ${renderActionCluster(block)}
      <div class="live-block-rendered">${rendered}</div>
    </div>
  `;
}

function renderLiveDocument() {
  const note = getActiveNote();
  el.liveBlocksContainer.classList.toggle('hidden', !note);
  state.blockTree = note ? parseBlockTree(note.content) : [];
  state.flatBlocks = flattenBlockTree(state.blockTree);
  if (!note) return;
  renderRecent(el.liveDocPane, state.notes, note.id, selectNote);
  showNote(el.liveBlocksContainer, note, {
    titles: () => new Set(state.notes.map((n) => (n.title || '').toLowerCase())),
    mermaid: (node) => requestAnimationFrame(() => renderMermaidDiagrams(node)),
    noteTitles: () => state.notes.map((n) => n.title).filter(Boolean),
    checkpoint: () => pushUndoSnapshot(getActiveNote(), true),
    onLink: ({ wikilink, term, tag }) => (wikilink ? openOrCreateNoteByTitle(wikilink, term) : setTagFilter(tag)),
    onChange: (content) => {
      const active = getActiveNote();
      if (!active) return;
      pushUndoSnapshot(active);
      if (state.editSessionBaseContent === null) {
        state.editSessionBaseContent = active.content;
        state.editSessionBaseTitle = active.title;
      }
      active.content = content;
      active.updatedAt = Date.now();
      active.updatedBy = state.user?.name || '';
      scheduleSave('edited');
    },
    onBlur: () => {
      if (state.editSessionBaseContent !== null) flushPendingSave('edited', { logActivity: true });
    }
  });
}

function updateLivePeerHighlights() {
  const peers = getPeersOnActiveNote();
  const blockEls = el.liveBlocksContainer.querySelectorAll('.live-block');
  blockEls.forEach((node) => {
    const p = node.dataset.blockPath;
    const block = getNodeByPath(state.blockTree, p);
    if (!block) return;
    const blockPeers = block.isContainer
      ? peers.filter((u) => (u.cursorLine || 1) === block.startLine + 1)
      : findPeersForBlock(block, peers);
    const primary = blockPeers[0] || null;
    const existingBadge = Array.from(node.children).find((c) => c.classList?.contains('block-peer-badge'));
    if (primary) {
      node.classList.add('has-peer');
      node.style.setProperty('--peer-color', primary.color);
      const label = `${primary.name}${primary.isTyping ? ' • печатает' : ''}`;
      if (existingBadge) {
        existingBadge.textContent = label;
        existingBadge.style.background = primary.color;
      } else {
        const badge = document.createElement('span');
        badge.className = 'block-peer-badge';
        badge.style.background = primary.color;
        badge.textContent = label;
        node.prepend(badge);
      }
    } else {
      node.classList.remove('has-peer');
      node.style.removeProperty('--peer-color');
      if (existingBadge) existingBadge.remove();
    }
  });
}

function startEditingBlock(blockPath, cursorAtEnd = true) {
  if (state.viewMode !== 'live' || !blockPath) return;
  if (state.editingBlockPath === blockPath && state.activeInlineTextarea) {
    state.activeInlineTextarea.focus();
    return;
  }

  commitActiveBlockIfNeeded(false);

  const note = getActiveNote();
  if (!note) return;
  state.blockTree = parseBlockTree(note.content);
  state.flatBlocks = flattenBlockTree(state.blockTree);
  const block = getNodeByPath(state.blockTree, blockPath);
  if (!block) return;

  pushUndoSnapshot(note, true);
  state.editingBlockPath = blockPath;
  state.editingBlockInitialRaw = block.raw;
  state.editSessionBaseContent = note.content;
  state.editSessionBaseTitle = note.title;
  renderLiveDocument(false);

  const ta = state.activeInlineTextarea;
  if (ta) {
    ta.focus();
    const pos = cursorAtEnd ? ta.value.length : 0;
    ta.setSelectionRange(pos, pos);
    ta.scrollIntoView({ block: 'nearest' });
  }
  runSyncNow();
}

function commitActiveBlockIfNeeded(rerender = true) {
  if (state.editingBlockPath === null) return;
  const note = getActiveNote();
  const block = getNodeByPath(state.blockTree, state.editingBlockPath);
  const ta = state.activeInlineTextarea;
  const baseContent = state.editSessionBaseContent;
  const baseTitle = state.editSessionBaseTitle;

  let changedInSession = false;
  if (note && block && ta) {
    if (ta.value !== block.raw || ta.value.trim() === '') {
      note.content = replaceBlockInContent(note.content, block, ta.value, { removeIfEmpty: true });
      note.updatedAt = Date.now();
      note.updatedBy = state.user?.name || '';
      el.markdownEditor.value = note.content;
    }
    changedInSession = baseContent !== null && note.content !== baseContent;
  }

  state.editingBlockPath = null;
  state.editingBlockInitialRaw = null;
  state.activeInlineTextarea = null;
  state.isTyping = false;

  if (note && changedInSession) {
    // Immediately save & log ONE single clean Activity Feed entry when user clicks "Готово" / finishes!
    state.dirtyNoteId = note.id;
    flushPendingSave('edited', {
      logActivity: true,
      diffBaseContent: baseContent,
      diffBaseTitle: baseTitle
    });
  } else if (note) {
    state.editSessionBaseContent = null;
    state.editSessionBaseTitle = null;
    const hist = getNoteHistory(note.id);
    if (hist.undo.length > 0 && snapshotsEqual(hist.undo[hist.undo.length - 1], makeSnapshot(note))) {
      hist.undo.pop();
    }
  }

  updateUndoRedoButtons();

  if (rerender) {
    renderLiveDocument(false);
    renderSideMetadata();
    graph?.sync(state.notes, getActiveNote(), state.onlineUsers);
  }
}

function applyBlockMutation(nextContent, toastMsg, highlightPath = null) {
  const note = getActiveNote();
  if (!note || nextContent === null || nextContent === undefined) return;
  const prevContent = note.content;
  const prevTitle = note.title;
  state.editingBlockPath = null;
  state.editingBlockInitialRaw = null;
  state.activeInlineTextarea = null;
  state.highlightedBlockPath = highlightPath;

  note.content = nextContent;
  note.updatedAt = Date.now();
  note.updatedBy = state.user?.name || '';
  el.markdownEditor.value = note.content;

  renderAll(false);
  state.dirtyNoteId = note.id;
  flushPendingSave('edited', {
    logActivity: true,
    diffBaseContent: prevContent,
    diffBaseTitle: prevTitle
  });
  if (toastMsg) showToast(toastMsg);
}

function handleDeleteBlock(blockPath) {
  const note = getActiveNote();
  if (!note || !blockPath) return;
  if (state.editingBlockPath === blockPath) {
    state.editingBlockPath = null;
    state.editingBlockInitialRaw = null;
    state.activeInlineTextarea = null;
  } else {
    commitActiveBlockIfNeeded(false);
  }
  pushUndoSnapshot(note, true);
  const next = deleteBlockByPath(note.content, blockPath);
  if (next === null) {
    showToast('Этот блок нельзя удалить');
    return;
  }
  applyBlockMutation(next, 'Блок удалён • Ctrl+Z чтобы вернуть');
}

function handleAddChildInside(targetPath) {
  commitActiveBlockIfNeeded(false);
  const note = getActiveNote();
  if (!note || !targetPath) return;
  const prevContent = note.content;
  const prevTitle = note.title;
  pushUndoSnapshot(note, true);
  const res = addChildBlockInside(note.content, targetPath, 'Новый вложенный блок');
  if (!res) {
    showToast('Сюда нельзя вложить блок');
    return;
  }
  note.content = res.content;
  note.updatedAt = Date.now();
  note.updatedBy = state.user?.name || '';
  el.markdownEditor.value = note.content;

  state.blockTree = parseBlockTree(note.content);
  state.flatBlocks = flattenBlockTree(state.blockTree);
  state.editingBlockPath = res.newChildPath;
  state.editingBlockInitialRaw = 'Новый вложенный блок';
  state.editSessionBaseContent = prevContent;
  state.editSessionBaseTitle = prevTitle;
  renderAll(false);

  const ta = state.activeInlineTextarea;
  if (ta) {
    ta.focus();
    ta.select();
    ta.scrollIntoView({ block: 'nearest' });
  }
  scheduleSave('edited', { logActivity: false });
}

function handleUnnestBlock(childPath) {
  commitActiveBlockIfNeeded(false);
  const note = getActiveNote();
  if (!note || !childPath) return;
  pushUndoSnapshot(note, true);
  const next = extractBlockFromParent(note.content, childPath);
  if (!next) return;
  applyBlockMutation(next, 'Блок вынесен из контейнера • Ctrl+Z отмена');
}

function handleToggleFold(containerPath) {
  commitActiveBlockIfNeeded(false);
  const note = getActiveNote();
  if (!note || !containerPath) return;
  const next = toggleContainerFold(note.content, containerPath);
  if (!next) return;
  note.content = next;
  note.updatedAt = Date.now();
  el.markdownEditor.value = note.content;
  renderLiveDocument(false);
  scheduleSave('edited');
}

function handleDropBlock(sourcePath, targetPath, position) {
  commitActiveBlockIfNeeded(false);
  const note = getActiveNote();
  if (!note) return;
  pushUndoSnapshot(note, true);
  const next = moveBlockByPath(note.content, sourcePath, targetPath, position);
  if (!next || next === note.content) return;
  const msg =
    position === 'inside'
      ? 'Блок вложен внутрь • Ctrl+Z отмена'
      : 'Блок перемещён • Ctrl+Z отмена';
  applyBlockMutation(next, msg);
}

function appendNewBlockAndEdit(initialText = '') {
  const view = state.viewMode === 'live' && getActiveNote() && toolbarTarget();
  if (view) {
    const text = view.value;
    const gap = !text || text.endsWith('\n\n') ? '' : text.endsWith('\n') ? '\n' : '\n\n';
    view.setRangeText(gap + initialText, text.length, text.length, 'select');
    view.focus();
    return;
  }
  commitActiveBlockIfNeeded(false);
  const note = getActiveNote();
  if (!note) return;

  const prevContent = note.content;
  const prevTitle = note.title;
  pushUndoSnapshot(note, true);
  const trimmedEnd = (note.content || '').replace(/\s+$/, '');
  const placeholder = initialText || 'Новый абзац';
  note.content = trimmedEnd ? `${trimmedEnd}\n\n${placeholder}` : placeholder;
  note.updatedAt = Date.now();
  el.markdownEditor.value = note.content;

  state.blockTree = parseBlockTree(note.content);
  state.flatBlocks = flattenBlockTree(state.blockTree);
  const lastPath = String(state.blockTree.length - 1);
  state.editingBlockPath = lastPath;
  state.editingBlockInitialRaw = placeholder;
  state.editSessionBaseContent = prevContent;
  state.editSessionBaseTitle = prevTitle;
  renderLiveDocument(false);

  const ta = state.activeInlineTextarea;
  if (ta) {
    ta.focus();
    if (!initialText) ta.select();
    else ta.setSelectionRange(ta.value.length, ta.value.length);
    ta.scrollIntoView({ block: 'nearest' });
  }
  scheduleSave('edited', { logActivity: false });
}

function wireInlineTextarea(ta, blockPath) {
  ta.addEventListener('input', () => {
    autoSizeTextarea(ta);
    const note = getActiveNote();
    const block = getNodeByPath(state.blockTree, blockPath);
    if (!note || !block) return;

    const newVal = ta.value;
    note.content = replaceBlockInContent(note.content, block, newVal, { removeIfEmpty: false });
    const lineCount = newVal.replace(/\r\n/g, '\n').split('\n').length;
    const oldEnd = block.endLine;
    block.raw = newVal;
    block.endLine = block.startLine + Math.max(1, lineCount) - 1;
    const delta = block.endLine - oldEnd;
    if (delta !== 0) {
      for (const other of state.flatBlocks) {
        if (other !== block && other.startLine > oldEnd) {
          other.startLine += delta;
          other.endLine += delta;
        }
      }
    }

    note.updatedAt = Date.now();
    note.updatedBy = state.user?.name || '';
    el.markdownEditor.value = note.content;

    state.isTyping = true;
    clearTimeout(state.typingTimer);
    state.typingTimer = setTimeout(() => {
      state.isTyping = false;
    }, 2200);

    renderStatusBar();
    renderTags();
    // Silent 180ms live save while typing (Activity Feed updates ONLY on "Готово"!)
    scheduleSave('edited', { logActivity: false });
  });

  ta.addEventListener('keydown', (e) => {
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.shiftKey && e.code === 'Backspace') {
      e.preventDefault();
      handleDeleteBlock(blockPath);
      return;
    }

    if (e.key === 'Tab') {
      e.preventDefault();
      const s = ta.selectionStart;
      ta.setRangeText('  ', s, ta.selectionEnd, 'end');
      ta.dispatchEvent(new Event('input'));
      return;
    }

    if (e.key === 'Escape' || (e.key === 'Enter' && mod)) {
      e.preventDefault();
      commitActiveBlockIfNeeded(true);
      return;
    }

    const flatIdx = state.flatBlocks.findIndex((b) => b.path === blockPath);
    if (e.key === 'ArrowUp' && ta.selectionStart === 0 && ta.selectionEnd === 0 && flatIdx > 0) {
      e.preventDefault();
      startEditingBlock(state.flatBlocks[flatIdx - 1].path, true);
      return;
    }

    if (
      e.key === 'ArrowDown' &&
      ta.selectionStart === ta.value.length &&
      ta.selectionEnd === ta.value.length &&
      flatIdx !== -1 &&
      flatIdx < state.flatBlocks.length - 1
    ) {
      e.preventDefault();
      startEditingBlock(state.flatBlocks[flatIdx + 1].path, false);
    }
  });
}

// ============================================================================
// Windows Desktop-Style Press-and-Drag Block Engine (Before / Inside / After)
// ============================================================================
const drag = {
  active: false,
  pending: null,
  ghostEl: null,
  targetPath: null,
  position: null,
  autoScrollRaf: null,
  lastClientY: 0
};

function clearDropVisuals() {
  el.liveBlocksContainer
    .querySelectorAll('.drop-before, .drop-after, .drop-inside, .is-drag-source')
    .forEach((n) => n.classList.remove('drop-before', 'drop-after', 'drop-inside', 'is-drag-source'));
}

function stopDrag(commit = false) {
  const srcPath = drag.pending?.sourcePath;
  const tgtPath = drag.targetPath;
  const pos = drag.position;
  const wasActive = drag.active;

  if (drag.autoScrollRaf) {
    cancelAnimationFrame(drag.autoScrollRaf);
    drag.autoScrollRaf = null;
  }
  if (drag.ghostEl) {
    drag.ghostEl.remove();
    drag.ghostEl = null;
  }
  clearDropVisuals();
  document.body.classList.remove('is-dragging-blocks');

  drag.active = false;
  drag.pending = null;
  drag.targetPath = null;
  drag.position = null;

  if (wasActive) {
    state.suppressClickUntil = Date.now() + 140;
    if (commit && srcPath && tgtPath && pos) {
      handleDropBlock(srcPath, tgtPath, pos);
    }
  }
}

function tickDragAutoScroll() {
  if (!drag.active) return;
  const rect = el.liveDocPane.getBoundingClientRect();
  const edge = 72;
  if (drag.lastClientY < rect.top + edge) {
    el.liveDocPane.scrollTop -= 11;
  } else if (drag.lastClientY > rect.bottom - edge) {
    el.liveDocPane.scrollTop += 11;
  }
  drag.autoScrollRaf = requestAnimationFrame(tickDragAutoScroll);
}

function updateDragTarget(clientX, clientY) {
  const srcPath = drag.pending?.sourcePath;
  if (!srcPath) return;

  if (drag.ghostEl) {
    drag.ghostEl.style.transform = `translate3d(${Math.round(clientX + 14)}px, ${Math.round(clientY + 14)}px, 0)`;
  }

  // Clear previous drop target styles (keep source dimmed)
  el.liveBlocksContainer
    .querySelectorAll('.drop-before, .drop-after, .drop-inside')
    .forEach((n) => n.classList.remove('drop-before', 'drop-after', 'drop-inside'));

  const hits = document.elementsFromPoint(clientX, clientY);
  let targetEl = null;
  for (const h of hits) {
    const blkEl = h.closest?.('.live-block');
    if (!blkEl) continue;
    const p = blkEl.dataset.blockPath;
    if (!p || p === srcPath || p.startsWith(`${srcPath}.`)) continue;
    targetEl = blkEl;
    break;
  }

  const hintEl = drag.ghostEl?.querySelector('.drag-ghost-hint');
  if (!targetEl) {
    drag.targetPath = null;
    drag.position = null;
    if (hintEl) {
      hintEl.className = 'drag-ghost-hint';
      hintEl.textContent = 'Наведите на блок, чтобы переместить или вложить';
    }
    return;
  }

  const tgtPath = targetEl.dataset.blockPath;
  const tgtNode = getNodeByPath(state.blockTree, tgtPath);
  const rect = targetEl.getBoundingClientRect();
  const relY = Math.max(0, Math.min(1, (clientY - rect.top) / Math.max(1, rect.height)));

  let position;
  if (tgtNode?.type === 'frontmatter') {
    position = 'after';
  } else if (relY < 0.25) {
    position = 'before';
  } else if (relY > 0.75) {
    position = 'after';
  } else {
    position = 'inside';
  }

  drag.targetPath = tgtPath;
  drag.position = position;
  targetEl.classList.add(`drop-${position}`);

  if (hintEl) {
    const label = getBlockPreviewLabel(tgtNode);
    if (position === 'inside') {
      hintEl.className = 'drag-ghost-hint inside';
      hintEl.textContent = `↳ Вложить внутрь «${label}»`;
    } else if (position === 'before') {
      hintEl.className = 'drag-ghost-hint';
      hintEl.textContent = `↑ Поместить выше «${label}»`;
    } else {
      hintEl.className = 'drag-ghost-hint';
      hintEl.textContent = `↓ Поместить ниже «${label}»`;
    }
  }
}

el.liveBlocksContainer.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || state.viewMode !== 'live') return;
  const handle = e.target.closest('[data-drag-handle]');
  if (!handle) {
    // Allow hold-and-drag on block body, but never hijack links, buttons, inputs, or active editor
    if (
      e.target.closest('a, button, input, textarea, [data-toggle-fold], .live-block.editing, .is-frontmatter')
    ) {
      return;
    }
  }

  const blockEl = handle
    ? handle.closest('.live-block')
    : e.target.closest('.live-block');
  if (!blockEl) return;

  const sourcePath = blockEl.dataset.blockPath;
  const sourceNode = getNodeByPath(state.blockTree, sourcePath);
  if (!sourceNode || sourceNode.type === 'frontmatter') return;

  drag.pending = {
    sourcePath,
    sourceEl: blockEl,
    sourceLabel: getBlockPreviewLabel(sourceNode),
    isHandle: Boolean(handle),
    startX: e.clientX,
    startY: e.clientY
  };
  drag.lastClientY = e.clientY;
});

window.addEventListener('pointermove', (e) => {
  if (!drag.pending) return;
  drag.lastClientY = e.clientY;

  if (!drag.active) {
    const dx = e.clientX - drag.pending.startX;
    const dy = e.clientY - drag.pending.startY;
    const threshold = drag.pending.isHandle ? 4 : 9;
    if (Math.hypot(dx, dy) < threshold) return;

    drag.active = true;
    document.body.classList.add('is-dragging-blocks');
    drag.pending.sourceEl?.classList.add('is-drag-source');

    const ghost = document.createElement('div');
    ghost.className = 'drag-ghost';
    ghost.innerHTML = `
      <div class="drag-ghost-title">⋮⋮ ${escapeHtml(drag.pending.sourceLabel)}</div>
      <div class="drag-ghost-hint">Перетащите выше, ниже или в центр блока</div>
    `;
    document.body.appendChild(ghost);
    drag.ghostEl = ghost;
    drag.autoScrollRaf = requestAnimationFrame(tickDragAutoScroll);
  }

  updateDragTarget(e.clientX, e.clientY);
});

window.addEventListener('pointerup', () => {
  if (drag.pending) stopDrag(true);
});

window.addEventListener('pointercancel', () => {
  if (drag.pending) stopDrag(false);
});

// ============================================================================
// Rendering All Views
// ============================================================================
function renderAll(fromRemote = false) {
  renderFolderTree();
  renderTags();
  renderHeaderInputs(fromRemote);
  renderActiveModeContent(fromRemote);
  renderSideMetadata();
  renderStatusBar();
  renderPresenceAndActivity();
  renderChangeInspector();
  updateUndoRedoButtons();
  updateAiContextBadge();
  graph?.sync(state.notes, getActiveNote(), state.onlineUsers);
}

// ============================================================================
// Activity Diff Inspector — Click any feed item to jump directly to the change
// ============================================================================
function findBlockPathForLine(oneBasedLine) {
  const target = Math.max(1, Number(oneBasedLine || 1));
  if (!state.flatBlocks.length) {
    const note = getActiveNote();
    if (note) {
      state.blockTree = parseBlockTree(note.content);
      state.flatBlocks = flattenBlockTree(state.blockTree);
    }
  }
  if (!state.flatBlocks.length) return null;

  // Prefer the deepest (most specific) block containing that exact line!
  let match = null;
  for (const b of state.flatBlocks) {
    if (target >= b.startLine + 1 && target <= b.endLine + 1) {
      if (!match || b.depth >= match.depth) match = b;
    }
  }
  if (match) return match.path;

  let closest = state.flatBlocks[0];
  let bestDist = Infinity;
  for (const b of state.flatBlocks) {
    const d = Math.abs(b.startLine + 1 - target);
    if (d < bestDist) {
      bestDist = d;
      closest = b;
    }
  }
  return closest.path;
}

function flashAndScrollBlock(blockPath) {
  renderLiveDocument();
  const block = getNodeByPath(state.blockTree, blockPath);
  if (block) flashLine(block.startLine + 1);
}

function scrollSourceEditorToLine(oneBasedLine) {
  const ed = el.markdownEditor;
  const lines = ed.value.split('\n');
  const idx = Math.min(Math.max(0, (oneBasedLine || 1) - 1), Math.max(0, lines.length - 1));
  let offset = 0;
  for (let i = 0; i < idx; i++) offset += lines[i].length + 1;
  const endOffset = offset + (lines[idx]?.length || 0);
  ed.focus();
  ed.setSelectionRange(offset, endOffset);
  const approxY = idx * 22;
  el.sourcePane.scrollTo({ top: Math.max(0, approxY - 160), behavior: 'smooth' });
}

function renderChangeInspector() {
  const item = state.inspectedActivity;
  if (!item) {
    el.changeInspector.classList.add('hidden');
    el.changeInspector.innerHTML = '';
    return;
  }

  const ch = item.change || null;
  const locParts = [];
  if (ch?.line) {
    locParts.push(ch.endLine && ch.endLine > ch.line ? `стр. ${ch.line}–${ch.endLine}` : `стр. ${ch.line}`);
  }
  if (ch?.heading) locParts.push(`§ ${ch.heading}`);
  const locPill = locParts.length
    ? `<span class="change-loc-pill">${escapeHtml(locParts.join(' • '))}</span>`
    : '';

  const delHtml = (ch?.removed || [])
    .map((line) => `<div class="diff-line diff-line-del">− ${escapeHtml(line)}</div>`)
    .join('');
  const addHtml = (ch?.added || [])
    .map((line) => `<div class="diff-line diff-line-add">+ ${escapeHtml(line)}</div>`)
    .join('');
  const diffBody =
    delHtml || addHtml
      ? `<div class="change-diff-lines">${delHtml}${addHtml}</div>`
      : `<div class="empty-muted" style="font-size:11.5px">Подробный дифф доступен для новых правок после обновления.</div>`;

  const canEdit = Boolean(item.noteId && state.notes.some((n) => n.id === item.noteId));

  el.changeInspector.innerHTML = `
    <div class="change-inspector-head">
      <div class="change-inspector-meta">
        <span class="presence-dot" style="background:${escapeHtml(item.color || '#f59e0b')}"></span>
        <strong>${escapeHtml(item.name)}</strong>
        <span>${actionToRussian(item.action)}</span>
        ${item.noteTitle ? `<span class="activity-target">«${escapeHtml(item.noteTitle)}»</span>` : ''}
        ${locPill}
        <span style="color:var(--text-muted);font-size:11px">${formatRelativeTime(item.ts)}</span>
      </div>
      <div class="change-inspector-actions">
        ${canEdit ? `<button type="button" class="block-done-btn" data-jump-edit-block="1">Редактировать это место</button>` : ''}
        <button type="button" class="icon-btn icon-btn-sm" data-close-inspector="1" title="Закрыть">✕</button>
      </div>
    </div>
    ${diffBody}
  `;
  el.changeInspector.classList.remove('hidden');
}

function inspectActivityItem(activityId) {
  const item = (state.activity || []).find((a) => a.id === activityId);
  if (!item) return;

  state.inspectedActivity = item;

  if (item.noteId && state.notes.some((n) => n.id === item.noteId)) {
    const needSwitchNote = state.activeNoteId !== item.noteId;
    if (needSwitchNote) {
      selectNote(item.noteId, { preserveInspector: true });
    } else if (state.viewMode === 'graph') {
      setViewMode('live');
    }

    const targetLine = item.change?.line || 1;
    if (state.viewMode === 'source') {
      scrollSourceEditorToLine(targetLine);
    } else {
      if (state.viewMode === 'read') setViewMode('live');
      const blockPath = findBlockPathForLine(targetLine);
      if (blockPath) {
        flashAndScrollBlock(blockPath);
      }
    }
  } else if (item.action === 'deleted') {
    showToast(`Заметка «${item.noteTitle}» была удалена — показано содержимое`);
  }

  renderChangeInspector();
  renderPresenceAndActivity();
  closeMobileSidebars();
}

function renderHeaderInputs(fromRemote = false) {
  const note = getActiveNote();
  if (!note) {
    el.noteTitleInput.value = '';
    el.noteFolderInput.value = '';
    return;
  }
  if (!fromRemote || document.activeElement !== el.noteTitleInput) {
    el.noteTitleInput.value = note.title || '';
  }
  if (!fromRemote || document.activeElement !== el.noteFolderInput) {
    el.noteFolderInput.value = note.folder || '';
  }
}

function renderActiveModeContent(fromRemote = false) {
  const note = getActiveNote();
  if (!note) {
    el.liveBlocksContainer.innerHTML = '';
    el.readPreview.innerHTML = '';
    el.markdownEditor.value = '';
    return;
  }

  // Keep source editor synced when not actively typing in it
  if (!fromRemote || document.activeElement !== el.markdownEditor) {
    el.markdownEditor.value = note.content || '';
  } else if (fromRemote && state.dirtyNoteId !== note.id && el.markdownEditor.value !== note.content) {
    const s = el.markdownEditor.selectionStart;
    const e = el.markdownEditor.selectionEnd;
    el.markdownEditor.value = note.content;
    el.markdownEditor.setSelectionRange(
      Math.min(s, note.content.length),
      Math.min(e, note.content.length)
    );
  }

  if (state.viewMode === 'live') {
    renderLiveDocument(fromRemote);
  } else if (state.viewMode === 'read') {
    el.readPreview.innerHTML = renderMarkdown(note.content, state.notes);
    renderMermaidDiagrams(el.readPreview);
  }
}

function renderSideMetadata() {
  const note = getActiveNote();
  if (!note) {
    el.backlinksList.innerHTML = '';
    el.outlineList.innerHTML = '';
    return;
  }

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

async function renderMermaidDiagrams(container) {
  if (!window.mermaid || !container) return;
  const blocks = container.querySelectorAll('.mermaid');
  if (blocks.length === 0) return;
  try {
    await window.mermaid.run({ nodes: blocks });
  } catch (err) {
    console.warn('Mermaid render skipped:', err);
  }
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
  const root = { name: '', path: '', folders: new Map(), notes: [], minOrder: Infinity, totalCount: 0 };
  const sortedNotes = [...notes].sort((a, b) => {
    const ao = Number.isFinite(a.order) ? a.order : 999999;
    const bo = Number.isFinite(b.order) ? b.order : 999999;
    if (ao !== bo) return ao - bo;
    return (a.title || '').localeCompare(b.title || '', 'ru');
  });

  for (const note of sortedNotes) {
    const ord = Number.isFinite(note.order) ? note.order : 999999;
    const folderPath = (note.folder || '').trim();
    if (!folderPath) {
      root.notes.push(note);
      if (ord < root.minOrder) root.minOrder = ord;
      root.totalCount++;
      continue;
    }
    const segments = folderPath.split('/').filter(Boolean);
    let cursor = root;
    cursor.totalCount++;
    if (ord < cursor.minOrder) cursor.minOrder = ord;
    let curPath = '';
    for (const seg of segments) {
      curPath = curPath ? `${curPath}/${seg}` : seg;
      if (!cursor.folders.has(seg)) {
        cursor.folders.set(seg, {
          name: seg,
          path: curPath,
          folders: new Map(),
          notes: [],
          minOrder: Infinity,
          totalCount: 0
        });
      }
      cursor = cursor.folders.get(seg);
      cursor.totalCount++;
      if (ord < cursor.minOrder) cursor.minOrder = ord;
    }
    cursor.notes.push(note);
  }
  return root;
}

function getSortedFolders(node) {
  return Array.from(node.folders.values()).sort((a, b) => {
    const ao = Number.isFinite(a.minOrder) ? a.minOrder : 999999;
    const bo = Number.isFinite(b.minOrder) ? b.minOrder : 999999;
    if (ao !== bo) return ao - bo;
    return a.name.localeCompare(b.name, 'ru');
  });
}

function flattenTreeNotesInVisualOrder(node) {
  const out = [...node.notes];
  for (const folder of getSortedFolders(node)) {
    out.push(...flattenTreeNotesInVisualOrder(folder));
  }
  return out;
}

function renderFolderTree() {
  flip(el.folderTree, drawFolderTree);
}

function drawFolderTree() {
  const filtered = getFilteredNotes();
  el.vaultCountMeta.textContent = `${state.notes.length} заметок`;

  const onlineByNote = new Map();
  for (const u of state.onlineUsers) {
    if (!u.noteId) continue;
    if (!onlineByNote.has(u.noteId)) onlineByNote.set(u.noteId, []);
    onlineByNote.get(u.noteId).push(u);
  }

  if (filtered.length === 0) {
    el.folderTree.liveHTML = '<div class="empty-muted" style="padding:12px">Заметки не найдены</div>';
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
      <div class="tree-note-row ${active ? 'active' : ''}" data-note-id="${escapeHtml(note.id)}" role="button" tabindex="0" title="Клик — открыть • Зажать и тянуть — переместить">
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
    for (const note of node.notes) out += renderNoteRow(note);
    const folders = getSortedFolders(node);
    for (const folder of folders) {
      const isOpen = !state.collapsedFolders.has(folder.path) || Boolean(state.searchQuery.trim());
      out += `
        <div class="tree-folder" data-folder-wrap="${escapeHtml(folder.path)}">
          <button type="button" class="tree-folder-btn ${isOpen ? 'open' : ''}" data-folder-path="${escapeHtml(folder.path)}" title="Клик — свернуть/развернуть • Зажать и тянуть — переместить папку">
            <svg class="tree-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4">
              <polyline points="9 18 15 12 9 6"></polyline>
            </svg>
            <svg class="tree-folder-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path>
            </svg>
            <span class="tree-folder-name">${escapeHtml(folder.name)}</span>
            <span class="tree-folder-count">${folder.totalCount}</span>
          </button>
          <div class="tree-children ${isOpen ? '' : 'hidden'}">${renderNode(folder)}</div>
        </div>
      `;
    }
    return out;
  };

  const rootDropHtml = `
    <div id="treeRootDropZone" class="tree-root-dropzone hidden">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="17 11 12 6 7 11"></polyline><line x1="12" y1="6" x2="12" y2="18"></line></svg>
      <span>Вынести в корень хранилища</span>
    </div>
  `;

  el.folderTree.liveHTML = rootDropHtml + renderNode(tree);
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
    el.tagsList.liveHTML = '<span class="empty-muted">Нет тегов</span>';
    return;
  }
  el.tagsList.liveHTML = sorted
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
    case 'moved':
      return 'переместил';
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

  el.onlineAvatars.liveHTML = users
    .slice(0, 5)
    .map(
      (u) =>
        `<span class="avatar-pill" style="background:${escapeHtml(u.color)}" title="${escapeHtml(u.name)} — ${escapeHtml(u.noteTitle || 'в обзоре')}">${escapeHtml((u.name || '?')[0].toUpperCase())}</span>`
    )
    .join('');

  const peersHere = getPeersOnActiveNote();
  if (peersHere.length > 0) {
    el.collabBanner.classList.remove('hidden');
    el.collabBanner.liveHTML = peersHere
      .map(
        (p) =>
          `<span><span class="presence-dot ${p.isTyping ? 'typing' : ''}" style="background:${escapeHtml(p.color)};margin-right:5px"></span><strong>${escapeHtml(p.name)}</strong> ${p.isTyping ? `сейчас печатает (строка ${p.cursorLine})` : `просматривает эту заметку`}</span>`
      )
      .join(' • ');
  } else {
    el.collabBanner.classList.add('hidden');
  }

  if (users.length === 0) {
    el.onlineUsersList.liveHTML = '<div class="empty-muted">Никого нет онлайн</div>';
  } else {
    el.onlineUsersList.liveHTML = users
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

  const rawFeed = state.activity || [];
  // Visually collapse consecutive duplicate entries (e.g. older autosave repeats)
  const feed = [];
  for (const item of rawFeed) {
    const prev = feed[feed.length - 1];
    const sameRepeat =
      prev &&
      prev.uid === item.uid &&
      prev.action === item.action &&
      prev.noteId === item.noteId &&
      (prev.change?.line || 0) === (item.change?.line || 0) &&
      (prev.change?.added?.[0] || '') === (item.change?.added?.[0] || '');
    if (sameRepeat) {
      prev._count = (prev._count || 1) + 1;
    } else {
      feed.push({ ...item, _count: 1 });
    }
  }

  if (feed.length === 0) {
    el.activityFeed.liveHTML = '<div class="empty-muted">Пока нет событий</div>';
  } else {
    el.activityFeed.liveHTML = feed
      .slice(0, 30)
      .map((item) => {
        const selected = state.inspectedActivity?.id === item.id;
        const targetHtml = item.noteTitle
          ? ` <span class="activity-target">«${escapeHtml(item.noteTitle)}»</span>`
          : '';
        const detailHtml = item.detail
          ? ` <span style="color:var(--text-muted)">${escapeHtml(item.detail)}</span>`
          : '';
        const repeatHtml =
          item._count > 1 ? `<span class="activity-repeat-pill">×${item._count}</span>` : '';
        const ch = item.change;
        const whereParts = [];
        if (ch?.line) whereParts.push(`стр. ${ch.line}`);
        if (ch?.heading) whereParts.push(`§ ${ch.heading}`);
        const whereHtml = whereParts.length
          ? `<div><span class="activity-where">${escapeHtml(whereParts.join(' • '))}</span></div>`
          : '';

        let snippetHtml = '';
        if (ch?.added?.length) {
          snippetHtml = `<div class="activity-snippet">+ ${escapeHtml(ch.added[0])}</div>`;
        } else if (ch?.removed?.length) {
          snippetHtml = `<div class="activity-snippet del">− ${escapeHtml(ch.removed[0])}</div>`;
        }

        const hasTarget = Boolean(item.noteId || ch);
        return `
          <div class="activity-item ${selected ? 'selected' : ''}" data-activity-id="${escapeHtml(item.id)}" role="button" tabindex="0">
            <span class="presence-dot" style="background:${escapeHtml(item.color || '#a855f7')};margin-right:6px"></span>
            <span class="activity-actor">${escapeHtml(item.name)}</span> ${actionToRussian(item.action)}${targetHtml}${detailHtml}${repeatHtml}
            ${whereHtml}
            ${snippetHtml}
            <div class="activity-foot">
              <span>${formatRelativeTime(item.ts)}</span>
              ${hasTarget ? '<span class="activity-jump-hint">Показать место →</span>' : ''}
            </div>
          </div>
        `;
      })
      .join('');
  }
}

// ============================================================================
// View Mode, Formatting & Modals
// ============================================================================
function setViewMode(mode) {
  if (state.viewMode === 'live' && mode !== 'live') {
    commitActiveBlockIfNeeded(false);
  }
  state.viewMode = mode;

  el.liveDocPane.classList.toggle('hidden', mode !== 'live');
  el.sourcePane.classList.toggle('hidden', mode !== 'source');
  el.readPane.classList.toggle('hidden', mode !== 'read');
  el.fullGraphPane.classList.toggle('hidden', mode !== 'graph');
  el.formattingToolbar.classList.toggle('hidden', mode === 'read' || mode === 'graph');

  document.querySelectorAll('.mode-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.mode === mode);
  });

  renderActiveModeContent(false);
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
    if (forceOpen) el.rightSidebar.classList.remove('collapsed-desktop');
    else el.rightSidebar.classList.toggle('collapsed-desktop');
    setTimeout(() => graph?.resize(), 40);
  }
}

function closeMobileSidebars() {
  el.leftSidebar.classList.remove('mobile-open');
  el.rightSidebar.classList.remove('mobile-open');
  el.mobileOverlay.classList.add('hidden');
}

function getActiveTextareaForToolbar() {
  if (state.viewMode === 'source') return el.markdownEditor;
  return state.viewMode === 'live' ? toolbarTarget() : null;
}

function insertWrap(before, after) {
  if (state.viewMode === 'live' && editorView() && !before.includes('\n')) return toggleWrap(editorView(), before, after);
  const ed = getActiveTextareaForToolbar();
  if (!ed) return;
  const start = ed.selectionStart;
  const end = ed.selectionEnd;
  const sel = ed.value.slice(start, end) || 'текст';
  ed.setRangeText(before + sel + after, start, end, 'select');
  ed.focus();
  ed.dispatchEvent(new Event('input'));
}

function insertLinePrefix(prefix) {
  if (state.viewMode === 'live' && editorView()) return setPrefix(editorView(), prefix);
  const ed = getActiveTextareaForToolbar();
  if (!ed) return;
  const start = ed.selectionStart;
  const lineStart = ed.value.lastIndexOf('\n', start - 1) + 1;
  ed.setRangeText(prefix, lineStart, lineStart, 'end');
  ed.focus();
  ed.dispatchEvent(new Event('input'));
}

function onSourceEditorInput() {
  const note = getActiveNote();
  if (!note) return;
  if (state.editSessionBaseContent === null) {
    state.editSessionBaseContent = note.content;
    state.editSessionBaseTitle = note.title;
  }
  pushUndoSnapshot(note, false);
  note.content = el.markdownEditor.value;
  note.updatedAt = Date.now();
  note.updatedBy = state.user?.name || '';

  state.isTyping = true;
  clearTimeout(state.typingTimer);
  state.typingTimer = setTimeout(() => {
    state.isTyping = false;
  }, 2200);

  renderSideMetadata();
  renderStatusBar();
  renderTags();
  graph?.sync(state.notes, note, state.onlineUsers);
  scheduleSave('edited', { logActivity: false });
}

function toggleCheckbox(lineIndex) {
  const note = getActiveNote();
  if (!note) return;
  const prevContent = note.content;
  pushUndoSnapshot(note, true);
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
  renderActiveModeContent(false);
  renderStatusBar();
  state.dirtyNoteId = note.id;
  flushPendingSave('toggled_task', {
    logActivity: true,
    diffBaseContent: prevContent,
    diffBaseTitle: note.title
  });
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
  commitActiveBlockIfNeeded(true);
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
      (n.folder || '').toLowerCase().includes(q) ||
      (n.content || '').replace(/data:image[^)]*/g, '').toLowerCase().includes(q)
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
          <span class="switcher-folder">${q && !(n.title || '').toLowerCase().includes(q) ? escapeHtml(((t, i) => (i < 0 ? '' : `…${t.slice(Math.max(0, i - 20), i + 40)}… · `))((n.content || '').replace(/data:image[^)]*/g, '').replace(/\n/g, ' '), (n.content || '').replace(/data:image[^)]*/g, '').toLowerCase().indexOf(q))) : ''}${escapeHtml(n.folder || 'Корень')}</span>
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

// Toolbar actions (keep focus on active inline textarea via mousedown preventDefault)
el.formattingToolbar.addEventListener('mousedown', (e) => {
  if (e.target.closest('button')) e.preventDefault();
});
el.formattingToolbar.querySelectorAll('[data-wrap-before]').forEach((btn) => {
  btn.addEventListener('click', () => insertWrap(btn.dataset.wrapBefore, btn.dataset.wrapAfter));
});
el.formattingToolbar.querySelectorAll('[data-prefix]').forEach((btn) => {
  btn.addEventListener('click', () => insertLinePrefix(btn.dataset.prefix));
});
el.insertTableBtn.addEventListener('click', () => {
  if (state.viewMode === 'live' && !state.activeInlineTextarea) {
    appendNewBlockAndEdit('| Колонка 1 | Колонка 2 |\n| :--- | :--- |\n| Значение 1 | Значение 2 |');
  } else {
    insertWrap('| Колонка 1 | Колонка 2 |\n| :--- | :--- |\n| ', ' | Значение |');
  }
});
el.undoBtn.addEventListener('click', performUndo);
el.redoBtn.addEventListener('click', performRedo);
el.shortcutsBtn.addEventListener('click', () => el.shortcutsModal.classList.remove('hidden'));
el.closeShortcutsBtn.addEventListener('click', () => el.shortcutsModal.classList.add('hidden'));
el.shortcutsModal.addEventListener('click', (e) => {
  if (e.target === el.shortcutsModal) el.shortcutsModal.classList.add('hidden');
});

el.changeInspector.addEventListener('click', (e) => {
  if (e.target.closest('[data-close-inspector]')) {
    state.inspectedActivity = null;
    state.highlightedBlockPath = null;
    renderChangeInspector();
    renderLiveDocument(false);
    renderPresenceAndActivity();
    return;
  }
  if (e.target.closest('[data-jump-edit-block]')) {
    const line = state.inspectedActivity?.change?.line || 1;
    if (state.viewMode === 'source') {
      scrollSourceEditorToLine(line);
    } else {
      if (state.viewMode !== 'live') setViewMode('live');
      const p = findBlockPathForLine(line);
      if (p) startEditingBlock(p, true);
    }
  }
});

el.quickSwitcherBtn.addEventListener('click', openQuickSwitcher);

// Live Preview Document interactions
el.liveBlocksContainer.addEventListener('click', (e) => {
  if (Date.now() < state.suppressClickUntil) {
    e.preventDefault();
    e.stopPropagation();
    return;
  }

  const finishBtn = e.target.closest('[data-finish-block]');
  if (finishBtn) {
    e.stopPropagation();
    commitActiveBlockIfNeeded(true);
    return;
  }

  const copyCodeBtn = e.target.closest('[data-copy-code]');
  if (copyCodeBtn) {
    e.stopPropagation();
    const codeText = copyCodeBtn.closest('.code-wrap')?.querySelector('code')?.textContent || '';
    navigator.clipboard?.writeText(codeText).then(() => showToast('Скопировано в буфер')).catch(() => {});
    return;
  }

  const aiImgBtn = e.target.closest('[data-ai-image-prompt]');
  if (aiImgBtn) {
    e.stopPropagation();
    const promptText = aiImgBtn.closest('.code-wrap')?.querySelector('code')?.textContent || '';
    openAiModal({ tab: 'image', imagePrompt: promptText, autoGenerate: true });
    return;
  }

  const delBtn = e.target.closest('[data-delete-block]');
  if (delBtn) {
    e.stopPropagation();
    handleDeleteBlock(delBtn.dataset.deleteBlock);
    return;
  }

  const nestBtn = e.target.closest('[data-nest-block]');
  if (nestBtn) {
    e.stopPropagation();
    handleAddChildInside(nestBtn.dataset.nestBlock);
    return;
  }

  const unnestBtn = e.target.closest('[data-unnest-block]');
  if (unnestBtn) {
    e.stopPropagation();
    handleUnnestBlock(unnestBtn.dataset.unnestBlock);
    return;
  }

  const foldBtn = e.target.closest('[data-toggle-fold]');
  if (foldBtn) {
    e.stopPropagation();
    handleToggleFold(foldBtn.dataset.toggleFold);
    return;
  }

  const editBtn = e.target.closest('[data-edit-block]');
  if (editBtn) {
    e.stopPropagation();
    startEditingBlock(editBtn.dataset.editBlock, true);
    return;
  }

  if (e.target.closest('[data-drag-handle]')) {
    e.stopPropagation();
    return;
  }

  // Let wikilinks, tags, external links, checkboxes, and active editors work directly
  const wl = e.target.closest('[data-wikilink]');
  if (wl) {
    e.preventDefault();
    e.stopPropagation();
    openOrCreateNoteByTitle(wl.dataset.wikilink, wl.textContent.trim());
    return;
  }

  const tag = e.target.closest('[data-tag]');
  if (tag) {
    e.stopPropagation();
    setTagFilter(tag.dataset.tag);
    return;
  }

  if (
    e.target.closest('a.ext-link') ||
    e.target.closest('input.md-checkbox') ||
    e.target.closest('textarea')
  ) {
    return;
  }

  const blockEl = e.target.closest('.live-block');
  if (blockEl) {
    const p = blockEl.dataset.blockPath;
    if (state.editingBlockPath !== p) {
      startEditingBlock(p, true);
    }
  }
});

// Clicking empty canvas outside active block commits it cleanly back to rendered Obsidian Markdown
el.liveDocPane.addEventListener('mousedown', (e) => {
  if (e.target.closest('.cm-editor')) return;
  if (state.editingBlockPath === null) return;
  if (e.target.closest('.live-block.editing')) return;
  if (e.target.closest('#appendBlockArea')) return;
  if (!e.target.closest('.live-block')) {
    commitActiveBlockIfNeeded(true);
  }
});

el.appendBlockArea.addEventListener('click', () => appendNewBlockAndEdit(''));

// Checkboxes work in both Live & Read modes
el.liveBlocksContainer.addEventListener('change', (e) => {
  if (e.target.classList.contains('md-checkbox')) {
    toggleCheckbox(Number(e.target.dataset.line));
  }
});
el.readPreview.addEventListener('change', (e) => {
  if (e.target.classList.contains('md-checkbox')) {
    toggleCheckbox(Number(e.target.dataset.line));
  }
});
el.readPreview.addEventListener('click', (e) => {
  const copyCodeBtn = e.target.closest('[data-copy-code]');
  if (copyCodeBtn) {
    e.stopPropagation();
    const codeText = copyCodeBtn.closest('.code-wrap')?.querySelector('code')?.textContent || '';
    navigator.clipboard?.writeText(codeText).then(() => showToast('Скопировано в буфер')).catch(() => {});
    return;
  }
  const aiImgBtn = e.target.closest('[data-ai-image-prompt]');
  if (aiImgBtn) {
    e.stopPropagation();
    const promptText = aiImgBtn.closest('.code-wrap')?.querySelector('code')?.textContent || '';
    openAiModal({ tab: 'image', imagePrompt: promptText, autoGenerate: true });
    return;
  }
  const wl = e.target.closest('[data-wikilink]');
  if (wl) {
    e.preventDefault();
    openOrCreateNoteByTitle(wl.dataset.wikilink, wl.textContent.trim());
    return;
  }
  const tag = e.target.closest('[data-tag]');
  if (tag) setTagFilter(tag.dataset.tag);
});

// Full Markdown source editor
el.markdownEditor.addEventListener('input', onSourceEditorInput);
el.markdownEditor.addEventListener('blur', () => {
  if (state.editSessionBaseContent !== null) {
    flushPendingSave('edited', { logActivity: true });
  }
});
el.markdownEditor.addEventListener('keydown', (e) => {
  if (e.key === 'Tab') {
    e.preventDefault();
    const start = el.markdownEditor.selectionStart;
    el.markdownEditor.setRangeText('  ', start, el.markdownEditor.selectionEnd, 'end');
    onSourceEditorInput();
  }
});

el.noteTitleInput.addEventListener('input', () => {
  const note = getActiveNote();
  if (!note) return;
  if (state.editSessionBaseTitle === null) {
    state.editSessionBaseTitle = note.title;
    state.editSessionBaseContent = note.content;
  }
  pushUndoSnapshot(note, false);
  note.title = el.noteTitleInput.value;
  note.updatedAt = Date.now();
  renderFolderTree();
  renderSideMetadata();
  graph?.sync(state.notes, note, state.onlineUsers);
  scheduleSave('renamed', { logActivity: false });
});
el.noteTitleInput.addEventListener('blur', () => {
  if (state.editSessionBaseTitle !== null) {
    flushPendingSave('renamed', { logActivity: true });
  }
});

el.noteFolderInput.addEventListener('input', () => {
  const note = getActiveNote();
  if (!note) return;
  pushUndoSnapshot(note, false);
  note.folder = el.noteFolderInput.value.trim().replace(/^\/+|\/+$/g, '');
  note.updatedAt = Date.now();
  renderFolderTree();
  scheduleSave('edited', { logActivity: false });
});
el.noteFolderInput.addEventListener('blur', () => {
  if (state.dirtyNoteId) flushPendingSave('edited', { logActivity: true });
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
  if (state.collapsedFolders.size > 0) state.collapsedFolders.clear();
  else state.collapsedFolders = allFolders;
  renderFolderTree();
});

// Delegated clicks inside Folder Tree
let suppressTreeClickUntil = 0;

el.folderTree.addEventListener('click', (e) => {
  if (Date.now() < suppressTreeClickUntil) {
    e.preventDefault();
    e.stopPropagation();
    return;
  }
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
  if (noteRow) selectNote(noteRow.dataset.noteId);
});

// ============================================================================
// Folder & Note Drag-and-Drop in Explorer Sidebar (Move, Nest, Unnest, Reorder)
// ============================================================================
const treeDrag = {
  pending: false,
  active: false,
  kind: null, // 'folder' | 'note'
  srcPath: '', // folder path when kind === 'folder'
  srcNoteId: '', // note id when kind === 'note'
  label: '',
  startX: 0,
  startY: 0,
  ghostEl: null,
  dropTarget: null, // { mode: 'root'|'folder-before'|'folder-after'|'folder-inside'|'note-before'|'note-after', path?, noteId?, el?, hint }
  hoverExpandTimer: null,
  hoverExpandPath: ''
};

function getParentFolderPath(folderPath) {
  const parts = String(folderPath || '').split('/').filter(Boolean);
  parts.pop();
  return parts.join('/');
}

function getLeafFolderName(folderPath) {
  const parts = String(folderPath || '').split('/').filter(Boolean);
  return parts[parts.length - 1] || '';
}

function isSameOrDescendantFolder(candidatePath, ancestorPath) {
  if (!ancestorPath) return false;
  return candidatePath === ancestorPath || candidatePath.startsWith(`${ancestorPath}/`);
}

function clearTreeDropIndicators() {
  el.folderTree
    .querySelectorAll('.tree-drop-before, .tree-drop-after, .tree-drop-inside, .drop-over')
    .forEach((n) => n.classList.remove('tree-drop-before', 'tree-drop-after', 'tree-drop-inside', 'drop-over'));
}

function clearTreeHoverExpand() {
  if (treeDrag.hoverExpandTimer) {
    clearTimeout(treeDrag.hoverExpandTimer);
    treeDrag.hoverExpandTimer = null;
  }
  treeDrag.hoverExpandPath = '';
}

function createTreeGhost(kind, label) {
  const ghost = document.createElement('div');
  ghost.className = 'tree-drag-ghost';
  const iconSvg =
    kind === 'folder'
      ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path></svg>'
      : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline></svg>';
  ghost.innerHTML = `
    <div class="tree-drag-ghost-head">${iconSvg}<span>${escapeHtml(label)}</span></div>
    <div class="tree-drag-ghost-hint">Перетащите на папку или между пунктами</div>
  `;
  document.body.appendChild(ghost);
  return ghost;
}

function updateTreeGhostPosition(x, y, hintText = '', isInside = false) {
  if (!treeDrag.ghostEl) return;
  treeDrag.ghostEl.style.left = `${Math.min(window.innerWidth - 290, x + 14)}px`;
  treeDrag.ghostEl.style.top = `${Math.min(window.innerHeight - 64, y + 14)}px`;
  const hintEl = treeDrag.ghostEl.querySelector('.tree-drag-ghost-hint');
  if (hintEl) {
    hintEl.textContent = hintText || 'Перетащите на папку или между пунктами';
    hintEl.classList.toggle('inside', Boolean(isInside));
  }
}

function hitTestTreeTarget(clientX, clientY) {
  const rootZone = document.getElementById('treeRootDropZone');
  if (rootZone && !rootZone.classList.contains('hidden')) {
    const r = rootZone.getBoundingClientRect();
    if (clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom) {
      return {
        mode: 'root',
        el: rootZone,
        hint: 'Вынести в корень хранилища',
        isInside: true
      };
    }
  }

  const elem = document.elementFromPoint(clientX, clientY);
  if (!elem || !el.folderTree.contains(elem)) return null;

  const folderBtn = elem.closest('.tree-folder-btn[data-folder-path]');
  if (folderBtn) {
    const targetPath = folderBtn.dataset.folderPath;
    const targetName = getLeafFolderName(targetPath);

    if (treeDrag.kind === 'folder') {
      if (isSameOrDescendantFolder(targetPath, treeDrag.srcPath)) return null;
      const rect = folderBtn.getBoundingClientRect();
      const ratio = (clientY - rect.top) / Math.max(1, rect.height);
      if (ratio < 0.25) {
        return {
          mode: 'folder-before',
          path: targetPath,
          el: folderBtn,
          hint: `Поставить выше «${targetName}»`,
          isInside: false
        };
      }
      if (ratio > 0.75) {
        return {
          mode: 'folder-after',
          path: targetPath,
          el: folderBtn,
          hint: `Поставить ниже «${targetName}»`,
          isInside: false
        };
      }
      return {
        mode: 'folder-inside',
        path: targetPath,
        el: folderBtn,
        hint: `Вложить в папку «${targetName}»`,
        isInside: true
      };
    }

    // Dragging a note onto a folder -> move note inside that folder
    return {
      mode: 'folder-inside',
      path: targetPath,
      el: folderBtn,
      hint: `Перенести в папку «${targetName}»`,
      isInside: true
    };
  }

  const noteRow = elem.closest('.tree-note-row[data-note-id]');
  if (noteRow) {
    const targetNoteId = noteRow.dataset.noteId;
    const targetNote = state.notes.find((n) => n.id === targetNoteId);
    if (!targetNote) return null;
    const rect = noteRow.getBoundingClientRect();
    const isBefore = (clientY - rect.top) < rect.height * 0.5;

    if (treeDrag.kind === 'note') {
      if (targetNoteId === treeDrag.srcNoteId) return null;
      return {
        mode: isBefore ? 'note-before' : 'note-after',
        noteId: targetNoteId,
        el: noteRow,
        hint: `${isBefore ? 'Поставить выше' : 'Поставить ниже'} «${targetNote.title}»`,
        isInside: false
      };
    }

    // Dragging a folder onto a note row -> place folder into that note's folder!
    const targetFolder = (targetNote.folder || '').trim();
    if (isSameOrDescendantFolder(targetFolder, treeDrag.srcPath)) return null;
    return {
      mode: isBefore ? 'note-before' : 'note-after',
      noteId: targetNoteId,
      path: targetFolder,
      el: noteRow,
      hint: targetFolder
        ? `Перенести в «${getLeafFolderName(targetFolder)}»`
        : 'Вынести в корень хранилища',
      isInside: false
    };
  }

  return null;
}

async function applyTreeMove(drop) {
  if (!drop) return;

  const fullTree = buildFolderTreeData(state.notes);
  const visualOrder = flattenTreeNotesInVisualOrder(fullTree);
  const updates = [];
  let detail = '';
  let logNoteId = null;
  let logNoteTitle = '';

  if (treeDrag.kind === 'folder') {
    const srcPath = treeDrag.srcPath;
    const leaf = getLeafFolderName(srcPath);
    const movingNotes = visualOrder.filter((n) => isSameOrDescendantFolder(n.folder || '', srcPath));
    if (movingNotes.length === 0) return;

    let destParent = '';
    if (drop.mode === 'root') {
      destParent = '';
    } else if (drop.mode === 'folder-inside') {
      destParent = drop.path;
    } else if (drop.mode === 'folder-before' || drop.mode === 'folder-after') {
      destParent = getParentFolderPath(drop.path);
    } else if (drop.mode === 'note-before' || drop.mode === 'note-after') {
      destParent = drop.path || '';
    }

    if (isSameOrDescendantFolder(destParent, srcPath)) {
      showToast('Нельзя вложить папку саму в себя');
      return;
    }

    const newBasePath = destParent ? `${destParent}/${leaf}` : leaf;
    const movingSet = new Set(movingNotes.map((n) => n.id));
    const remaining = visualOrder.filter((n) => !movingSet.has(n.id));

    // Compute exact insertion index in visual list
    let insertIdx = remaining.length;
    if (drop.mode === 'root') {
      insertIdx = 0;
    } else if (drop.mode === 'folder-before') {
      const idx = remaining.findIndex((n) => isSameOrDescendantFolder(n.folder || '', drop.path));
      insertIdx = idx === -1 ? 0 : idx;
    } else if (drop.mode === 'folder-after') {
      let lastIdx = -1;
      remaining.forEach((n, i) => {
        if (isSameOrDescendantFolder(n.folder || '', drop.path)) lastIdx = i;
      });
      insertIdx = lastIdx === -1 ? remaining.length : lastIdx + 1;
    } else if (drop.mode === 'folder-inside') {
      let lastIdx = -1;
      remaining.forEach((n, i) => {
        if (isSameOrDescendantFolder(n.folder || '', drop.path)) lastIdx = i;
      });
      insertIdx = lastIdx === -1 ? remaining.length : lastIdx + 1;
    } else if (drop.mode === 'note-before' || drop.mode === 'note-after') {
      const idx = remaining.findIndex((n) => n.id === drop.noteId);
      insertIdx = idx === -1 ? remaining.length : drop.mode === 'note-before' ? idx : idx + 1;
    }

    // Remap folders for all notes inside srcPath (including nested subfolders)
    const folderRemap = new Map();
    for (const n of movingNotes) {
      const oldF = (n.folder || '').trim();
      const nextF =
        oldF === srcPath ? newBasePath : `${newBasePath}${oldF.slice(srcPath.length)}`;
      folderRemap.set(n.id, nextF);
    }

    const finalSequence = [
      ...remaining.slice(0, insertIdx),
      ...movingNotes,
      ...remaining.slice(insertIdx)
    ];

    finalSequence.forEach((n, idx) => {
      const nextFolder = folderRemap.has(n.id) ? folderRemap.get(n.id) : (n.folder || '').trim();
      const nextOrder = idx;
      if (nextFolder !== (n.folder || '').trim() || nextOrder !== n.order) {
        updates.push({ id: n.id, folder: nextFolder, order: nextOrder });
      }
    });

    if (updates.length === 0) return;

    // Remap collapsedFolders state if needed & expand destination folder so moved folder stays visible
    const nextCollapsed = new Set();
    for (const cp of state.collapsedFolders) {
      if (cp === srcPath) nextCollapsed.add(newBasePath);
      else if (cp.startsWith(`${srcPath}/`)) nextCollapsed.add(`${newBasePath}${cp.slice(srcPath.length)}`);
      else nextCollapsed.add(cp);
    }
    if (destParent) nextCollapsed.delete(destParent);
    state.collapsedFolders = nextCollapsed;

    logNoteId = movingNotes[0].id;
    logNoteTitle = leaf;
    detail =
      newBasePath !== srcPath
        ? `папка «${srcPath}» → «${newBasePath}» (${movingNotes.length} зам.)`
        : `изменён порядок папки «${leaf}»`;
  } else if (treeDrag.kind === 'note') {
    const srcNote = state.notes.find((n) => n.id === treeDrag.srcNoteId);
    if (!srcNote) return;

    let destFolder = (srcNote.folder || '').trim();
    const remaining = visualOrder.filter((n) => n.id !== srcNote.id);
    let insertIdx = remaining.length;

    if (drop.mode === 'root') {
      destFolder = '';
      insertIdx = 0;
    } else if (drop.mode === 'folder-inside') {
      destFolder = drop.path;
      let lastIdx = -1;
      remaining.forEach((n, i) => {
        if ((n.folder || '').trim() === destFolder) lastIdx = i;
      });
      if (lastIdx === -1) {
        remaining.forEach((n, i) => {
          if (isSameOrDescendantFolder(n.folder || '', destFolder)) lastIdx = i;
        });
      }
      insertIdx = lastIdx === -1 ? remaining.length : lastIdx + 1;
      state.collapsedFolders.delete(destFolder);
    } else if (drop.mode === 'note-before' || drop.mode === 'note-after') {
      const targetNote = state.notes.find((n) => n.id === drop.noteId);
      if (!targetNote) return;
      destFolder = (targetNote.folder || '').trim();
      const idx = remaining.findIndex((n) => n.id === drop.noteId);
      insertIdx = idx === -1 ? remaining.length : drop.mode === 'note-before' ? idx : idx + 1;
    }

    const finalSequence = [
      ...remaining.slice(0, insertIdx),
      srcNote,
      ...remaining.slice(insertIdx)
    ];

    finalSequence.forEach((n, idx) => {
      const nextFolder = n.id === srcNote.id ? destFolder : (n.folder || '').trim();
      const nextOrder = idx;
      if (nextFolder !== (n.folder || '').trim() || nextOrder !== n.order) {
        updates.push({ id: n.id, folder: nextFolder, order: nextOrder });
      }
    });

    if (updates.length === 0) return;

    logNoteId = srcNote.id;
    logNoteTitle = srcNote.title;
    detail =
      destFolder !== (srcNote.folder || '').trim()
        ? destFolder
          ? `в папку «${destFolder}»`
          : 'в корень хранилища'
        : 'изменён порядок в списке';
  }

  // Optimistic local update for instant 0ms response
  const patchMap = new Map(updates.map((u) => [u.id, u]));
  state.notes = state.notes.map((n) => {
    const p = patchMap.get(n.id);
    if (!p) return n;
    return { ...n, folder: p.folder, order: p.order };
  });
  state.lastMutationSeq = ++state.opSeq;
  persistLocalCache();

  const activeNote = getActiveNote();
  if (activeNote && el.noteFolderInput) {
    el.noteFolderInput.value = activeNote.folder || '';
  }
  renderFolderTree();
  graph?.update(state.notes, state.activeNoteId, state.onlineUsers);

  try {
    const res = await api.reorganizeVault({
      updates,
      noteId: logNoteId,
      noteTitle: logNoteTitle,
      detail
    });
    if (res.version) state.version = Number(res.version);
    if (res.notes) {
      // Preserve unsaved local text if user is currently editing a note
      const editingId = state.dirtyNoteId;
      const localActiveContent =
        editingId ? state.notes.find((n) => n.id === editingId)?.content : null;
      state.notes = res.notes.map((rn) =>
        editingId && rn.id === editingId && typeof localActiveContent === 'string'
          ? { ...rn, content: localActiveContent }
          : rn
      );
    }
    if (res.activity) state.activity = res.activity;
    persistLocalCache();
    renderFolderTree();
    renderPresenceAndActivity();
    graph?.update(state.notes, state.activeNoteId, state.onlineUsers);
    broadcastChannel?.postMessage({ type: 'PING_SYNC' });
    showToast(detail ? `Перемещено: ${detail}` : 'Перемещено');
  } catch (err) {
    showToast(err.message || 'Не удалось переместить');
    runSyncNow();
  }
}

function stopTreeDrag(commit) {
  const drop = commit ? treeDrag.dropTarget : null;
  clearTreeDropIndicators();
  clearTreeHoverExpand();

  if (treeDrag.ghostEl) {
    if (drop) treeDrag.ghostEl.remove();
    else flyBack(treeDrag.ghostEl, el.folderTree.querySelector('.tree-dragging')?.getBoundingClientRect());
    treeDrag.ghostEl = null;
  }

  el.folderTree.querySelectorAll('.tree-dragging').forEach((n) => n.classList.remove('tree-dragging'));
  const rootZone = document.getElementById('treeRootDropZone');
  if (rootZone) rootZone.classList.add('hidden');

  const wasActive = treeDrag.active;
  const savedDrag = { ...treeDrag };
  treeDrag.pending = false;
  treeDrag.active = false;
  treeDrag.dropTarget = null;

  window.removeEventListener('mousemove', onTreeDragMove);
  window.removeEventListener('mouseup', onTreeDragEnd);

  if (wasActive) {
    suppressTreeClickUntil = Date.now() + 260;
    if (commit && drop) {
      // Restore kind/src fields temporarily for applyTreeMove
      treeDrag.kind = savedDrag.kind;
      treeDrag.srcPath = savedDrag.srcPath;
      treeDrag.srcNoteId = savedDrag.srcNoteId;
      applyTreeMove(drop);
    }
  }
}

function onTreeDragMove(e) {
  if (!treeDrag.pending && !treeDrag.active) return;

  if (!treeDrag.active) {
    const dist = Math.hypot(e.clientX - treeDrag.startX, e.clientY - treeDrag.startY);
    if (dist < 6) return;
    treeDrag.active = true;
    treeDrag.pending = false;
    treeDrag.ghostEl = createTreeGhost(treeDrag.kind, treeDrag.label);

    const rootZone = document.getElementById('treeRootDropZone');
    if (rootZone) rootZone.classList.remove('hidden');

    if (treeDrag.kind === 'folder') {
      const wrap = el.folderTree.querySelector(
        `.tree-folder[data-folder-wrap="${CSS.escape(treeDrag.srcPath)}"]`
      );
      wrap?.classList.add('tree-dragging');
    } else if (treeDrag.kind === 'note') {
      const row = el.folderTree.querySelector(
        `.tree-note-row[data-note-id="${CSS.escape(treeDrag.srcNoteId)}"]`
      );
      row?.classList.add('tree-dragging');
    }
  }

  // Smooth edge auto-scroll inside left sidebar
  const scrollBox = el.folderTree.closest('.sidebar-scroll');
  if (scrollBox) {
    const sr = scrollBox.getBoundingClientRect();
    if (e.clientY < sr.top + 36) scrollBox.scrollTop -= 10;
    else if (e.clientY > sr.bottom - 36) scrollBox.scrollTop += 10;
  }

  clearTreeDropIndicators();
  const target = hitTestTreeTarget(e.clientX, e.clientY);
  treeDrag.dropTarget = target;

  if (target?.el) {
    if (target.mode === 'root') target.el.classList.add('drop-over');
    else if (target.mode === 'folder-inside') target.el.classList.add('tree-drop-inside');
    else if (target.mode === 'folder-before' || target.mode === 'note-before') {
      target.el.classList.add('tree-drop-before');
    } else if (target.mode === 'folder-after' || target.mode === 'note-after') {
      target.el.classList.add('tree-drop-after');
    }
  }

  // Auto-expand collapsed folder after hovering over it for 480ms
  if (target?.mode === 'folder-inside' && target.path && state.collapsedFolders.has(target.path)) {
    if (treeDrag.hoverExpandPath !== target.path) {
      clearTreeHoverExpand();
      treeDrag.hoverExpandPath = target.path;
      treeDrag.hoverExpandTimer = setTimeout(() => {
        state.collapsedFolders.delete(target.path);
        renderFolderTree();
        const rz = document.getElementById('treeRootDropZone');
        if (rz && treeDrag.active) rz.classList.remove('hidden');
      }, 480);
    }
  } else {
    clearTreeHoverExpand();
  }

  updateTreeGhostPosition(e.clientX, e.clientY, target?.hint || '', target?.isInside);
}

function onTreeDragEnd() {
  stopTreeDrag(true);
}

el.folderTree.addEventListener('mousedown', (e) => {
  if (e.button !== 0) return;
  if (e.target.closest('[data-delete-id]')) return;

  const folderBtn = e.target.closest('.tree-folder-btn[data-folder-path]');
  if (folderBtn) {
    treeDrag.pending = true;
    treeDrag.active = false;
    treeDrag.kind = 'folder';
    treeDrag.srcPath = folderBtn.dataset.folderPath;
    treeDrag.srcNoteId = '';
    treeDrag.label = getLeafFolderName(treeDrag.srcPath);
    treeDrag.startX = e.clientX;
    treeDrag.startY = e.clientY;
    window.addEventListener('mousemove', onTreeDragMove);
    window.addEventListener('mouseup', onTreeDragEnd);
    return;
  }

  const noteRow = e.target.closest('.tree-note-row[data-note-id]');
  if (noteRow) {
    const n = state.notes.find((x) => x.id === noteRow.dataset.noteId);
    if (!n) return;
    treeDrag.pending = true;
    treeDrag.active = false;
    treeDrag.kind = 'note';
    treeDrag.srcNoteId = n.id;
    treeDrag.srcPath = '';
    treeDrag.label = n.title || 'Без названия';
    treeDrag.startX = e.clientX;
    treeDrag.startY = e.clientY;
    window.addEventListener('mousemove', onTreeDragMove);
    window.addEventListener('mouseup', onTreeDragEnd);
  }
});

el.tagsList.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-tag]');
  if (btn) setTagFilter(btn.dataset.tag);
});

el.backlinksList.addEventListener('click', (e) => {
  const card = e.target.closest('[data-note-id]');
  if (card && card.dataset.noteId) selectNote(card.dataset.noteId);
});

el.outlineList.addEventListener('click', (e) => {
  const item = e.target.closest('[data-heading-id]');
  if (!item) return;
  if (state.viewMode === 'source' || state.viewMode === 'graph') {
    setViewMode('live');
  }
  const target = document.getElementById(item.dataset.headingId);
  if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
});

el.onlineUsersList.addEventListener('click', (e) => {
  const row = e.target.closest('[data-note-id]');
  if (row && row.dataset.noteId) selectNote(row.dataset.noteId);
});

el.activityFeed.addEventListener('click', (e) => {
  const item = e.target.closest('[data-activity-id]');
  if (item && item.dataset.activityId) {
    inspectActivityItem(item.dataset.activityId);
  }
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

// Quick switcher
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
  commitActiveBlockIfNeeded(true);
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
  commitActiveBlockIfNeeded(true);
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
      state.version = Number(res.version || state.version);
      state.resetEpoch = Number(res.resetEpoch || state.resetEpoch);
      state.activity = res.activity || state.activity;
      state.lastMutationSeq = ++state.opSeq;
      persistLocalCache();
      state.activeNoteId = state.notes[0]?.id || null;
      state.editingBlockPath = null;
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
        state.version = Number(res.version || state.version);
        state.resetEpoch = Number(res.resetEpoch || state.resetEpoch);
        state.activity = res.activity || state.activity;
        state.lastMutationSeq = ++state.opSeq;
        persistLocalCache();
        state.activeNoteId = state.notes[0]?.id || null;
        state.editingBlockPath = null;
        renderAll(false);
        showToast('База Spirebound восстановлена');
        broadcastChannel?.postMessage({ type: 'PING_SYNC' });
      } catch (err) {
        showToast(err.message || 'Ошибка сброса');
      }
    }
  );
});

// Global keyboard shortcuts (layout-independent via e.code: works on both RU & EN!)
window.addEventListener('keydown', (e) => {
  if (!state.user) return;
  const mod = e.ctrlKey || e.metaKey;
  const code = e.code;
  const activeTag = document.activeElement?.tagName;
  const isEditingText = activeTag === 'TEXTAREA' || activeTag === 'INPUT';
  const isInNoteEditor =
    document.activeElement === el.markdownEditor ||
    document.activeElement === state.activeInlineTextarea;

  // Undo: Ctrl+Z (supports both native typing undo inside open block AND document-level multi-block undo)
  if (mod && !e.shiftKey && !e.altKey && code === 'KeyZ') {
    if (document.activeElement === state.activeInlineTextarea) {
      // Let browser native undo unwind typing inside the currently open block first;
      // once back to the block's opening text, step backward in document history!
      if (state.activeInlineTextarea.value !== state.editingBlockInitialRaw) {
        return;
      }
      e.preventDefault();
      performUndo();
      return;
    }
    if (document.activeElement === el.markdownEditor) {
      // Let native textarea undo work while typing raw markdown unless stack has cross-mode edits
      return;
    }
    if (!isEditingText) {
      e.preventDefault();
      performUndo();
      return;
    }
  }

  // Redo: Ctrl+Y or Ctrl+Shift+Z
  if ((mod && !e.shiftKey && code === 'KeyY') || (mod && e.shiftKey && code === 'KeyZ')) {
    if (document.activeElement === el.markdownEditor) return;
    if (
      document.activeElement === state.activeInlineTextarea &&
      state.activeInlineTextarea.value !== state.editingBlockInitialRaw
    ) {
      return;
    }
    if (!isEditingText || document.activeElement === state.activeInlineTextarea) {
      e.preventDefault();
      performRedo();
      return;
    }
  }

  // Save now: Ctrl+S (commits immediately + logs 1 clean Activity entry!)
  if (mod && code === 'KeyS') {
    e.preventDefault();
    if (state.editingBlockPath !== null) {
      commitActiveBlockIfNeeded(true);
    } else {
      flushPendingSave('edited', { logActivity: true });
    }
    showToast('Сохранено');
    return;
  }

  // Toggle Google AI Studio chat drawer: Ctrl+J
  if (mod && !e.shiftKey && code === 'KeyJ') {
    e.preventDefault();
    if (!el.aiDrawer.classList.contains('hidden')) {
      el.aiDrawer.classList.add('hidden');
    } else {
      openAiModal({ tab: 'chat' });
    }
    return;
  }

  // Quick Switcher: Ctrl+K
  if (mod && code === 'KeyK') {
    e.preventDefault();
    openQuickSwitcher();
    return;
  }

  // Search vault: Ctrl+Shift+F
  if (mod && e.shiftKey && code === 'KeyF') {
    e.preventDefault();
    if (el.leftSidebar.classList.contains('collapsed-desktop')) toggleLeftSidebar();
    el.searchInput.focus();
    el.searchInput.select();
    return;
  }

  // New note: Alt+N
  if (e.altKey && !mod && code === 'KeyN') {
    e.preventDefault();
    openNewNoteModal();
    return;
  }

  // Cycle view modes (Живой -> Исходник -> Чтение -> Живой): Ctrl+E
  if (mod && !e.shiftKey && code === 'KeyE') {
    e.preventDefault();
    const order = ['live', 'source', 'read'];
    const next = order[(order.indexOf(state.viewMode) + 1) % order.length];
    setViewMode(next);
    const names = { live: 'Живой', source: 'Исходник', read: 'Чтение' };
    showToast(`Режим: ${names[next]}`);
    return;
  }

  // Toggle Fullscreen Graph: Ctrl+G
  if (mod && !e.shiftKey && code === 'KeyG') {
    e.preventDefault();
    setViewMode(state.viewMode === 'graph' ? 'live' : 'graph');
    return;
  }

  // Toggle Left / Right Sidebars: Ctrl+\ and Ctrl+Shift+\
  if (mod && code === 'Backslash') {
    e.preventDefault();
    if (e.shiftKey) toggleRightSidebar(false);
    else toggleLeftSidebar();
    return;
  }

  // Shortcuts help modal: Ctrl+/
  if (mod && code === 'Slash') {
    e.preventDefault();
    el.shortcutsModal.classList.toggle('hidden');
    return;
  }

  // Text formatting inside Live block or Source editor (Ctrl+B, Ctrl+I, Ctrl+L, Ctrl+Shift+H, Ctrl+Shift+C)
  if (mod && (isInNoteEditor || (!isEditingText && state.viewMode === 'live'))) {
    if (!e.shiftKey && code === 'KeyB') {
      e.preventDefault();
      insertWrap('**', '**');
      return;
    }
    if (!e.shiftKey && code === 'KeyI') {
      e.preventDefault();
      insertWrap('*', '*');
      return;
    }
    if (!e.shiftKey && code === 'KeyL') {
      e.preventDefault();
      insertWrap('[[', ']]');
      return;
    }
    if (e.shiftKey && code === 'KeyH') {
      e.preventDefault();
      insertWrap('==', '==');
      return;
    }
    if (e.shiftKey && code === 'KeyC') {
      e.preventDefault();
      insertWrap('`', '`');
      return;
    }
  }

  // Escape cancels drag, closes dropdowns/modals, or clears diff inspector
  if (e.key === 'Escape') {
    if (treeDrag.pending || treeDrag.active) {
      stopTreeDrag(false);
      return;
    }
    if (drag.pending || drag.active) {
      stopDrag(false);
      return;
    }
    if (closeAllAiDropdowns()) {
      return;
    }
    el.quickSwitcherModal.classList.add('hidden');
    el.newNoteModal.classList.add('hidden');
    el.storageInfoModal.classList.add('hidden');
    el.shortcutsModal.classList.add('hidden');
    el.aiDrawer.classList.add('hidden');
    closeConfirm();
    if (state.inspectedActivity && !isInNoteEditor) {
      state.inspectedActivity = null;
      state.highlightedBlockPath = null;
      renderChangeInspector();
      renderLiveDocument(false);
      renderPresenceAndActivity();
    }
  }
});

// ============================================================================
// Real Multi-Turn Streaming AI Chat & Nano Banana Art Drawer
// ============================================================================
const AI_SVG = {
  sparkle:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z"></path></svg>',
  zap:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"></polygon></svg>',
  cpu:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="2"></rect><rect x="9" y="9" width="6" height="6"></rect><path d="M9 1v3M15 1v3M9 20v3M15 20v3M20 9h3M20 14h3M1 9h3M1 14h3"></path></svg>',
  layers:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="12 2 2 7 12 12 22 7 12 2"></polygon><polyline points="2 17 12 22 22 17"></polyline><polyline points="2 12 12 17 22 12"></polyline></svg>',
  fileText:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="16" y1="13" x2="8" y2="13"></line><line x1="16" y1="17" x2="8" y2="17"></line></svg>',
  slash:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"></circle><line x1="4.93" y1="4.93" x2="19.07" y2="19.07"></line></svg>',
  filePlus:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="12" y1="18" x2="12" y2="12"></line><line x1="9" y1="15" x2="15" y2="15"></line></svg>',
  copy:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>',
  check:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"></polyline></svg>',
  refresh:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="1 4 1 10 7 10"></polyline><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"></path></svg>',
  alert:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="8" x2="12" y2="12"></line><line x1="12" y1="16" x2="12.01" y2="16"></line></svg>',
  code:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="16 18 22 12 16 6"></polyline><polyline points="8 6 2 12 8 18"></polyline></svg>',
  compass:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"></circle><polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76"></polygon></svg>',
  search:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg>',
  edit:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path></svg>',
  eye:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle></svg>',
  x:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>',
  undo:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7v6h6"></path><path d="M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13"></path></svg>'
};

const AI_TEXT_MODEL_META = {
  'deepseek-v4.1-flash': {
    provider: 'opencode',
    brand: 'DeepSeek',
    label: 'DeepSeek V4.1 Flash',
    short: 'DS V4.1',
    icon: AI_SVG.layers,
    tone: 'emerald'
  },
  'deepseek-v4.1-flash-deep': {
    provider: 'opencode',
    brand: 'DeepSeek',
    label: 'DeepSeek V4.1 Глубокий',
    short: 'DS Deep',
    icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"></circle><path d="M12 7v5l3 3"></path></svg>',
    tone: 'emerald'
  },
  'gemini-3.5-flash-lite': {
    provider: 'gemini',
    brand: 'Gemini',
    label: '3.5 Flash-Lite',
    short: '3.5 Lite',
    icon: AI_SVG.zap,
    tone: 'amber'
  },
  'gemini-3.1-flash-lite': {
    provider: 'gemini',
    brand: 'Gemini',
    label: '3.1 Flash-Lite',
    short: '3.1 Lite',
    icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09z"></path><path d="m12 15-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2z"></path></svg>',
    tone: 'amber'
  },
  'gemini-helium': {
    provider: 'gemini',
    brand: 'Gemini',
    label: 'Gemini Helium',
    short: 'Helium',
    icon: AI_SVG.sparkle,
    tone: ''
  },
  'gemini-4-neon': {
    provider: 'gemini',
    brand: 'Gemini',
    label: 'Gemini 4 Neon',
    short: '4 Neon',
    icon: AI_SVG.cpu,
    tone: 'sky'
  }
};

function generateChatSessionId() {
  return `ses_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function getActiveAiProvider() {
  if (state.aiTab === 'image') return 'gemini';
  return AI_TEXT_MODEL_META[state.aiTextModel]?.provider || 'gemini';
}

function getSessionOpenCodeKey() {
  return sessionStorage.getItem(SESSION_OPENCODE_KEY) || '';
}

function updateAiKeyBannerVisibility() {
  if (!el.aiKeyBanner) return;
  const provider = getActiveAiProvider();
  if (provider === 'opencode') {
    const hasKey = state.aiOpencodeConfigured || Boolean(getSessionOpenCodeKey());
    el.aiKeyBanner.classList.toggle('hidden', hasKey);
    if (el.aiKeyBannerText) {
      el.aiKeyBannerText.innerHTML =
        '<strong>Нужен ключ OpenCode Go:</strong> добавьте <code>OPENCODE_API_KEY</code> в Vercel → Environment Variables + Redeploy.';
    }
    el.aiSessionKeyInput.placeholder = 'Или вставьте ключ oc_sk_... на эту сессию браузера...';
  } else {
    const hasKey = state.aiConfigured || Boolean(getSessionAiKey());
    el.aiKeyBanner.classList.toggle('hidden', hasKey);
    if (el.aiKeyBannerText) {
      el.aiKeyBannerText.innerHTML =
        '<strong>Нужен ключ Google AI Studio:</strong> добавьте <code>GEMINI_API_KEY</code> в Vercel → Environment Variables + Redeploy.';
    }
    el.aiSessionKeyInput.placeholder = 'Или вставьте ключ Gemini на эту сессию браузера...';
  }
}

const AI_IMAGE_MODEL_META = {
  'gemini-nano-banana-2.1': { label: 'Nano Banana 2.1' },
  'gemini-3.1-flash-lite-image': { label: 'Nano Banana 2 Lite' },
  'gemini-nano-banana-3': { label: 'Nano Banana 3 · Paid' }
};

function getSessionAiKey() {
  return sessionStorage.getItem(SESSION_AI_KEY) || '';
}

function loadAiPrefs() {
  try {
    const raw = localStorage.getItem(AI_PREFS_STORAGE_KEY);
    if (!raw) return;
    const p = JSON.parse(raw);
    if (p.textModel && AI_TEXT_MODEL_META[p.textModel]) state.aiTextModel = p.textModel;
    if (p.imageModel && AI_IMAGE_MODEL_META[p.imageModel]) state.aiImageModel = p.imageModel;
    if (['all', 'note', 'none'].includes(p.contextScope)) state.aiContextScope = p.contextScope;
    if (typeof p.includePrompts === 'boolean') state.aiIncludePrompts = p.includePrompts;
    if (typeof p.includeUnsaved === 'boolean') state.aiIncludeUnsaved = p.includeUnsaved;
    if (typeof p.allowEdits === 'boolean') state.aiAllowEdits = p.allowEdits;
  } catch {
    // ignore
  }
}

function saveAiPrefs() {
  try {
    localStorage.setItem(
      AI_PREFS_STORAGE_KEY,
      JSON.stringify({
        textModel: state.aiTextModel,
        imageModel: state.aiImageModel,
        contextScope: state.aiContextScope,
        includePrompts: state.aiIncludePrompts,
        includeUnsaved: state.aiIncludeUnsaved,
        allowEdits: state.aiAllowEdits
      })
    );
  } catch {
    // ignore
  }
}

function loadAiChatHistory() {
  try {
    const raw = localStorage.getItem(AI_CHAT_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed.messages)) state.aiMessages = parsed.messages.slice(-40);
    if (typeof parsed.interactionId === 'string') state.aiInteractionId = parsed.interactionId;
    if (Number.isFinite(parsed.contextVaultVersion)) state.aiContextVaultVersion = parsed.contextVaultVersion;
    if (typeof parsed.contextKey === 'string') state.aiContextKey = parsed.contextKey;
    if (typeof parsed.chatSessionId === 'string' && parsed.chatSessionId.startsWith('ses_')) {
      state.aiChatSessionId = parsed.chatSessionId;
    }
  } catch {
    // ignore
  }
  if (!state.aiChatSessionId) state.aiChatSessionId = generateChatSessionId();
}

function saveAiChatHistory() {
  try {
    localStorage.setItem(
      AI_CHAT_STORAGE_KEY,
      JSON.stringify({
        messages: state.aiMessages.slice(-40),
        interactionId: state.aiInteractionId,
        contextVaultVersion: state.aiContextVaultVersion,
        contextKey: state.aiContextKey,
        chatSessionId: state.aiChatSessionId
      })
    );
  } catch {
    // ignore
  }
}

function closeAllAiDropdowns(exceptDropdown = null) {
  let closedAny = false;
  [
    [el.aiModelDropdown, el.aiModelDropdownBtn, el.aiModelMenu],
    [el.aiContextDropdown, el.aiContextDropdownBtn, el.aiContextMenu],
    [el.aiImageModelDropdown, el.aiImageModelDropdownBtn, el.aiImageModelMenu]
  ].forEach(([wrap, btn, menu]) => {
    if (!wrap || wrap === exceptDropdown) return;
    if (wrap.classList.contains('open')) {
      wrap.classList.remove('open');
      menu?.classList.add('hidden');
      btn?.setAttribute('aria-expanded', 'false');
      closedAny = true;
    }
  });
  return closedAny;
}

function toggleAiDropdown(wrap, btn, menu) {
  const willOpen = !wrap.classList.contains('open');
  closeAllAiDropdowns(willOpen ? wrap : null);
  wrap.classList.toggle('open', willOpen);
  menu.classList.toggle('hidden', !willOpen);
  btn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
}

function syncAiModelUi() {
  const meta = AI_TEXT_MODEL_META[state.aiTextModel] || AI_TEXT_MODEL_META['gemini-helium'];
  el.aiModelTriggerLabel.textContent = meta.label;
  el.aiModelTriggerIcon.innerHTML = meta.icon;
  el.aiModelTriggerIcon.className = `ai-dd-icon${meta.tone ? ` ${meta.tone}` : ''}`;

  el.aiModelMenu.querySelectorAll('[data-text-model]').forEach((btn) => {
    const isSel = btn.dataset.textModel === state.aiTextModel;
    btn.classList.toggle('active', isSel);
    btn.setAttribute('aria-selected', isSel ? 'true' : 'false');
  });
}

function syncAiImageModelUi() {
  const meta = AI_IMAGE_MODEL_META[state.aiImageModel] || AI_IMAGE_MODEL_META['gemini-nano-banana-2.1'];
  el.aiImageModelTriggerLabel.textContent = meta.label;
  el.aiImageModelMenu.querySelectorAll('[data-image-model]').forEach((btn) => {
    const isSel = btn.dataset.imageModel === state.aiImageModel;
    btn.classList.toggle('active', isSel);
    btn.setAttribute('aria-selected', isSel ? 'true' : 'false');
  });
}

function getContextSummaryInfo() {
  const note = getActiveNote();
  const includedNotes = state.notes.filter((n) => {
    if (!state.aiIncludePrompts && (n.folder === 'Промпты' || String(n.folder || '').startsWith('Промпты/'))) {
      return false;
    }
    return true;
  });

  if (state.aiContextScope === 'all') {
    const chars = includedNotes.reduce((sum, n) => sum + (n.content?.length || 0), 0);
    return {
      count: includedNotes.length,
      kb: Math.max(1, Math.round(chars / 1024)),
      badge: `Весь сайт · ${includedNotes.length} зам.`,
      noteTitle: note?.title || 'нет заметки'
    };
  }
  if (state.aiContextScope === 'note') {
    const chars = note?.content?.length || 0;
    return {
      count: note ? 1 : 0,
      kb: Math.max(1, Math.round(chars / 1024)),
      badge: note ? `Заметка: ${note.title}` : 'Нет заметки',
      noteTitle: note?.title || 'нет заметки'
    };
  }
  return {
    count: 0,
    kb: 0,
    badge: 'Без контекста',
    noteTitle: note?.title || 'нет заметки'
  };
}

function updateAiContextBadge() {
  if (!el.aiContextDropdownBtn) return;
  const info = getContextSummaryInfo();

  el.aiContextNoteName.textContent = info.noteTitle;
  el.aiIncludePromptsCheck.checked = state.aiIncludePrompts;
  el.aiIncludeUnsavedCheck.checked = state.aiIncludeUnsaved;
  if (el.aiAllowEditsCheck) el.aiAllowEditsCheck.checked = state.aiAllowEdits;

  el.aiContextDropdownBtn.classList.remove('scope-all', 'scope-note', 'scope-none');
  el.aiContextDropdownBtn.classList.add(`scope-${state.aiContextScope}`);

  if (state.aiContextScope === 'all') {
    el.aiContextTriggerIcon.innerHTML = AI_SVG.layers;
    el.aiContextTriggerLabel.textContent = 'Весь сайт';
    el.aiContextCountBadge.textContent = `${info.count} зам.`;
    el.aiContextCountBadge.classList.remove('hidden');
    el.aiContextStats.textContent = `${info.count} зам. · ~${info.kb} КБ`;
  } else if (state.aiContextScope === 'note') {
    el.aiContextTriggerIcon.innerHTML = AI_SVG.fileText;
    el.aiContextTriggerLabel.textContent = info.noteTitle;
    el.aiContextCountBadge.textContent = '1 зам.';
    el.aiContextCountBadge.classList.remove('hidden');
    el.aiContextStats.textContent = `1 зам. · ~${info.kb} КБ`;
  } else {
    el.aiContextTriggerIcon.innerHTML = AI_SVG.slash;
    el.aiContextTriggerLabel.textContent = 'Без контекста';
    el.aiContextCountBadge.classList.add('hidden');
    el.aiContextStats.textContent = 'отключён';
  }

  el.aiContextMenu.querySelectorAll('[data-context-scope]').forEach((btn) => {
    const active = btn.dataset.contextScope === state.aiContextScope;
    btn.classList.toggle('active', active);
  });

  el.aiContextOptionsGroup.classList.toggle('disabled', state.aiContextScope === 'none');
  const promptsRow = el.aiIncludePromptsCheck.closest('.ai-check-row');
  if (promptsRow) {
    promptsRow.style.opacity = state.aiContextScope === 'all' ? '1' : '0.45';
    promptsRow.style.pointerEvents = state.aiContextScope === 'all' ? '' : 'none';
  }

  if (state.aiMessages.length === 0 && el.aiChatMessages) {
    renderAiChatMessages(false);
  }
}

function setAiTab(tab) {
  state.aiTab = tab;
  closeAllAiDropdowns();
  document.querySelectorAll('.ai-tab').forEach((btn) => {
    const active = btn.dataset.aiTab === tab;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', active ? 'true' : 'false');
  });
  el.aiTabChat.classList.toggle('hidden', tab !== 'chat');
  el.aiTabImage.classList.toggle('hidden', tab !== 'image');
  updateAiKeyBannerVisibility();
}

// Parse ```spirebound-edit ... ``` proposal blocks from assistant messages
function parseAiMessageSegments(rawText) {
  const text = String(rawText || '');
  const segments = [];
  const edits = [];
  const regex = /```spirebound-edit[ \t]*\r?\n([\s\S]*?)```/g;
  let lastIdx = 0;
  let match;

  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIdx) {
      const before = text.slice(lastIdx, match.index).trim();
      if (before) segments.push({ type: 'markdown', text: before });
    }
    const jsonRaw = match[1].trim();
    let parsed = null;
    try {
      parsed = JSON.parse(jsonRaw);
    } catch {
      // Try stripping trailing commas before } or ] as a gentle safety net
      try {
        parsed = JSON.parse(jsonRaw.replace(/,\s*([}\]])/g, '$1'));
      } catch {
        parsed = null;
      }
    }

    if (parsed && typeof parsed === 'object' && parsed.action && parsed.noteTitle) {
      const editIdx = edits.length;
      const action = ['replace', 'append', 'create', 'rewrite'].includes(parsed.action)
        ? parsed.action
        : 'append';
      let noteTitle = String(parsed.noteTitle).replace(/^\[\[|\]\]$/g, '').trim();
      let folder = typeof parsed.folder === 'string' ? parsed.folder.trim().replace(/^\/+|\/+$/g, '') : '';
      if (action === 'create' && !folder && noteTitle.includes('/')) {
        const parts = noteTitle.split('/');
        noteTitle = parts.pop().trim();
        folder = parts.join('/').trim();
      }
      const proposal = {
        action,
        noteTitle,
        folder,
        summary: typeof parsed.summary === 'string' ? parsed.summary.trim() : '',
        find: typeof parsed.find === 'string' ? parsed.find : '',
        replace: typeof parsed.replace === 'string' ? parsed.replace : '',
        content: typeof parsed.content === 'string' ? parsed.content : ''
      };
      edits.push(proposal);
      segments.push({ type: 'edit', editIdx, proposal });
    } else {
      segments.push({ type: 'markdown', text: match[0] });
    }
    lastIdx = regex.lastIndex;
  }

  const tail = text.slice(lastIdx);
  const openFenceIdx = tail.search(/```spirebound-edit\b/);
  if (openFenceIdx !== -1) {
    const beforeFence = tail.slice(0, openFenceIdx).trim();
    if (beforeFence) segments.push({ type: 'markdown', text: beforeFence });
    segments.push({ type: 'edit-streaming' });
  } else if (tail.trim()) {
    segments.push({ type: 'markdown', text: tail.trim() });
  }

  return { segments, edits };
}

function findNoteForEdit(proposal) {
  const rawTitle = String(proposal.noteTitle || '').trim();
  const baseTitle = rawTitle.includes('/') ? rawTitle.split('/').pop().trim() : rawTitle;
  const lowerRaw = rawTitle.toLowerCase();
  const lowerBase = baseTitle.toLowerCase();

  return (
    state.notes.find((n) => n.title.toLowerCase() === lowerRaw) ||
    state.notes.find((n) => n.title.toLowerCase() === lowerBase) ||
    state.notes.find((n) => `${n.folder}/${n.title}`.toLowerCase() === lowerRaw) ||
    null
  );
}

function findReplaceRange(content, findStr) {
  if (!findStr) return null;
  const src = String(content || '');
  const exactIdx = src.indexOf(findStr);
  if (exactIdx !== -1) {
    return { start: exactIdx, end: exactIdx + findStr.length };
  }

  // Fallback: CRLF-tolerant line-by-line trimmed match
  const srcLines = src.split('\n');
  const findLines = findStr.replace(/\r\n/g, '\n').split('\n');
  if (findLines.length === 0) return null;

  for (let i = 0; i <= srcLines.length - findLines.length; i++) {
    let allMatch = true;
    for (let j = 0; j < findLines.length; j++) {
      if (srcLines[i + j].trim() !== findLines[j].trim()) {
        allMatch = false;
        break;
      }
    }
    if (allMatch) {
      let start = 0;
      for (let k = 0; k < i; k++) start += srcLines[k].length + 1;
      let len = 0;
      for (let j = 0; j < findLines.length; j++) {
        len += srcLines[i + j].length + (j < findLines.length - 1 ? 1 : 0);
      }
      return { start, end: start + len };
    }
  }
  return null;
}

function renderDiffLines(lines, kind, maxLines = 12) {
  const shown = lines.slice(0, maxLines);
  const prefix = kind === 'del' ? '− ' : '+ ';
  let html = shown
    .map((l) => `<div class="ai-diff-line ${kind}">${prefix}${escapeHtml(l)}</div>`)
    .join('');
  if (lines.length > maxLines) {
    html += `<div class="ai-diff-line meta">… и ещё ${lines.length - maxLines} стр.</div>`;
  }
  return html;
}

function renderAiEditCardHtml(msg, msgIdx, editIdx, proposal) {
  const editState = (msg.editStates && msg.editStates[editIdx]) || { status: 'pending' };
  const targetNote = findNoteForEdit(proposal);
  const isCreate = proposal.action === 'create' || (!targetNote && proposal.action !== 'replace');

  const actionLabels = {
    replace: { label: 'Изменение', cls: '', icon: AI_SVG.edit },
    append: { label: 'Дополнение', cls: 'append', icon: AI_SVG.filePlus },
    create: { label: 'Новая заметка', cls: 'create', icon: AI_SVG.filePlus },
    rewrite: { label: 'Перезапись', cls: 'rewrite', icon: AI_SVG.edit }
  };
  const meta = isCreate ? actionLabels.create : actionLabels[proposal.action] || actionLabels.append;
  const noteDisplay =
    isCreate && proposal.folder ? `${proposal.folder}/${proposal.noteTitle}` : proposal.noteTitle;

  if (editState.status === 'rejected') {
    return `
      <div class="ai-edit-card rejected">
        <div class="ai-edit-rejected-bar">
          <span>Отклонено: <strong>${escapeHtml(noteDisplay)}</strong>${proposal.summary ? ` — ${escapeHtml(proposal.summary)}` : ''}</span>
          <button type="button" class="ai-edit-ghost-btn" data-restore-edit="${msgIdx}:${editIdx}">Вернуть</button>
        </div>
      </div>
    `;
  }

  let diffHtml = '';
  let warnHtml = '';
  let replaceMissing = false;

  if (proposal.action === 'replace') {
    const matchRange = targetNote ? findReplaceRange(targetNote.content, proposal.find) : null;
    if (!targetNote) {
      warnHtml = `<div class="ai-edit-warn">${AI_SVG.alert}<span>Заметка «${escapeHtml(proposal.noteTitle)}» не найдена — будет создана новая при применении.</span></div>`;
      replaceMissing = true;
    } else if (!matchRange) {
      warnHtml = `<div class="ai-edit-warn">${AI_SVG.alert}<span>Исходный фрагмент уже изменился в заметке — можно безопасно добавить новый текст в конец.</span></div>`;
      replaceMissing = true;
    }
    const delLines = proposal.find ? proposal.find.split('\n') : [];
    const addLines = proposal.replace ? proposal.replace.split('\n') : [];
    diffHtml =
      (delLines.length ? renderDiffLines(delLines, 'del', 10) : '') +
      (addLines.length ? renderDiffLines(addLines, 'add', 12) : '<div class="ai-diff-line meta">(фрагмент будет удалён)</div>');
  } else if (proposal.action === 'rewrite') {
    const oldCount = targetNote ? String(targetNote.content || '').split('\n').length : 0;
    const newLines = String(proposal.content || '').split('\n');
    diffHtml =
      `<div class="ai-diff-line meta">Перезапись заметки: было ${oldCount} стр. → станет ${newLines.length} стр.</div>` +
      renderDiffLines(newLines, 'add', 14);
  } else {
    const newLines = String(proposal.content || proposal.replace || '').split('\n');
    diffHtml = renderDiffLines(newLines, 'add', 14);
  }

  const isApplied = editState.status === 'applied';
  const badgeHtml = isApplied
    ? `<span class="ai-edit-badge applied">${AI_SVG.check}<span>Применено</span></span>`
    : `<span class="ai-edit-badge ${meta.cls}">${meta.icon}<span>${meta.label}</span></span>`;

  const footerHtml = isApplied
    ? `
      <div class="ai-edit-actions">
        <div class="ai-edit-btn-group">
          <button type="button" class="ai-edit-ghost-btn" data-open-edit-note="${msgIdx}:${editIdx}">${AI_SVG.eye}<span>Открыть заметку</span></button>
        </div>
        <div class="ai-edit-btn-group">
          <button type="button" class="ai-edit-ghost-btn danger" data-rollback-edit="${msgIdx}:${editIdx}">${AI_SVG.undo}<span>Откатить</span></button>
        </div>
      </div>
    `
    : `
      <div class="ai-edit-actions">
        <div class="ai-edit-btn-group">
          <button type="button" class="ai-edit-approve-btn" data-apply-edit="${msgIdx}:${editIdx}">
            ${AI_SVG.check}
            <span>${replaceMissing && targetNote ? 'Добавить в конец' : isCreate ? 'Создать заметку' : 'Применить правку'}</span>
          </button>
          ${targetNote ? `<button type="button" class="ai-edit-ghost-btn" data-open-edit-note="${msgIdx}:${editIdx}">${AI_SVG.eye}<span>Открыть</span></button>` : ''}
        </div>
        <button type="button" class="ai-edit-ghost-btn danger" data-reject-edit="${msgIdx}:${editIdx}">${AI_SVG.x}<span>Отклонить</span></button>
      </div>
    `;

  return `
    <div class="ai-edit-card${isApplied ? ' applied' : ''}">
      <div class="ai-edit-head">
        <div class="ai-edit-head-left">
          ${badgeHtml}
          <button type="button" class="ai-edit-note-btn" data-open-edit-note="${msgIdx}:${editIdx}" title="Перейти к заметке">${escapeHtml(noteDisplay)}</button>
        </div>
      </div>
      ${proposal.summary ? `<div class="ai-edit-summary">${escapeHtml(proposal.summary)}</div>` : ''}
      ${warnHtml}
      <div class="ai-edit-diff">${diffHtml}</div>
      ${footerHtml}
    </div>
  `;
}

async function applyAiEditProposal(msgIdx, editIdx, { silentToast = false } = {}) {
  const msg = state.aiMessages[msgIdx];
  if (!msg?.text) return false;
  const { edits } = parseAiMessageSegments(msg.text);
  const proposal = edits[editIdx];
  if (!proposal) return false;

  msg.editStates = msg.editStates || {};
  if (msg.editStates[editIdx]?.status === 'applied') return true;

  const targetNote = findNoteForEdit(proposal);
  const isCreate = proposal.action === 'create' || (!targetNote && proposal.action !== 'replace') || (!targetNote && proposal.action === 'replace');

  try {
    if (isCreate && !targetNote) {
      const content = proposal.content || proposal.replace || `# ${proposal.noteTitle}\n\n`;
      const res = await api.createNote({
        title: proposal.noteTitle,
        folder: proposal.folder || '',
        content
      });
      state.notes.push(res.note);
      state.version = Number(res.version || state.version);
      if (res.activity) state.activity = res.activity;
      state.lastMutationSeq = ++state.opSeq;
      persistLocalCache();

      msg.editStates[editIdx] = {
        status: 'applied',
        wasCreated: true,
        appliedNoteId: res.note.id,
        appliedTitle: res.note.title
      };
      saveAiChatHistory();
      selectNote(res.note.id);
      renderAll(false);
      renderAiChatMessages(false);
      broadcastChannel?.postMessage({ type: 'PING_SYNC' });
      if (!silentToast) showToast(`Создана заметка «${res.note.title}»`);
      return true;
    }

    if (!targetNote) return false;

    const prevContent = targetNote.content || '';
    const prevTitle = targetNote.title;
    let nextContent = prevContent;

    if (proposal.action === 'replace') {
      const range = findReplaceRange(prevContent, proposal.find);
      if (range) {
        nextContent = prevContent.slice(0, range.start) + proposal.replace + prevContent.slice(range.end);
      } else {
        const addition = proposal.replace || proposal.content || '';
        const trimmed = prevContent.replace(/\s+$/, '');
        nextContent = trimmed ? `${trimmed}\n\n${addition}` : addition;
      }
    } else if (proposal.action === 'rewrite') {
      nextContent = proposal.content || prevContent;
    } else {
      // append
      const addition = proposal.content || proposal.replace || '';
      const trimmed = prevContent.replace(/\s+$/, '');
      nextContent = trimmed ? `${trimmed}\n\n${addition}` : addition;
    }

    pushUndoSnapshot(targetNote, true);
    targetNote.content = nextContent;
    targetNote.updatedAt = Date.now();
    targetNote.updatedBy = state.user?.name || targetNote.updatedBy;
    state.lastMutationSeq = ++state.opSeq;
    persistLocalCache();

    // If user is currently viewing another note, switch to the updated note so they see the diff live
    if (state.activeNoteId !== targetNote.id) {
      selectNote(targetNote.id);
    } else {
      state.editingBlockPath = null;
      el.markdownEditor.value = targetNote.content;
      renderAll(false);
    }

    const res = await api.updateNote({
      id: targetNote.id,
      title: targetNote.title,
      folder: targetNote.folder,
      content: targetNote.content,
      actionType: 'edited',
      logActivity: true,
      diffBaseContent: prevContent,
      diffBaseTitle: prevTitle
    });
    if (res.version) state.version = Number(res.version);
    if (res.activity) state.activity = res.activity;
    persistLocalCache();
    renderPresenceAndActivity();
    broadcastChannel?.postMessage({ type: 'PING_SYNC' });

    msg.editStates[editIdx] = {
      status: 'applied',
      wasCreated: false,
      appliedNoteId: targetNote.id,
      appliedTitle: targetNote.title,
      prevContent,
      prevTitle
    };
    saveAiChatHistory();
    renderAiChatMessages(false);
    if (!silentToast) showToast(`Правка применена к «${targetNote.title}» • Ctrl+Z отмена`);
    return true;
  } catch (err) {
    showToast(err.message || 'Не удалось применить правку');
    return false;
  }
}

async function rollbackAiEditProposal(msgIdx, editIdx) {
  const msg = state.aiMessages[msgIdx];
  const st = msg?.editStates?.[editIdx];
  if (!st || st.status !== 'applied') return;

  try {
    if (st.wasCreated && st.appliedNoteId) {
      const res = await api.deleteNote(st.appliedNoteId);
      state.notes = state.notes.filter((n) => n.id !== st.appliedNoteId);
      if (res.version) state.version = Number(res.version);
      if (res.activity) state.activity = res.activity;
      state.lastMutationSeq = ++state.opSeq;
      if (state.activeNoteId === st.appliedNoteId) {
        state.activeNoteId = state.notes[0]?.id || null;
      }
      persistLocalCache();
      renderAll(false);
      renderPresenceAndActivity();
      broadcastChannel?.postMessage({ type: 'PING_SYNC' });
    } else if (st.appliedNoteId) {
      const note = state.notes.find((n) => n.id === st.appliedNoteId);
      if (note && typeof st.prevContent === 'string') {
        const currentContent = note.content;
        note.content = st.prevContent;
        note.updatedAt = Date.now();
        state.lastMutationSeq = ++state.opSeq;
        persistLocalCache();
        if (state.activeNoteId === note.id) {
          state.editingBlockPath = null;
          el.markdownEditor.value = note.content;
        }
        renderAll(false);
        const res = await api.updateNote({
          id: note.id,
          title: note.title,
          folder: note.folder,
          content: note.content,
          actionType: 'edited',
          logActivity: true,
          diffBaseContent: currentContent,
          diffBaseTitle: note.title
        });
        if (res.version) state.version = Number(res.version);
        if (res.activity) state.activity = res.activity;
        persistLocalCache();
        renderPresenceAndActivity();
        broadcastChannel?.postMessage({ type: 'PING_SYNC' });
      }
    }

    msg.editStates[editIdx] = { status: 'pending' };
    saveAiChatHistory();
    renderAiChatMessages(false);
    showToast('Правка откачена');
  } catch (err) {
    showToast(err.message || 'Не удалось откатить правку');
  }
}

function renderAiChatMessages(scrollToBottom = true) {
  if (!state.aiMessages.length) {
    const info = getContextSummaryInfo();
    const scopeLine =
      state.aiContextScope === 'all'
        ? `Подключена вся база сайта: ${info.count} заметок`
        : state.aiContextScope === 'note'
          ? `Открытая заметка: «${info.noteTitle}»`
          : 'Режим свободного диалога (без заметок)';

    el.aiChatMessages.innerHTML = `
      <div class="ai-empty-state">
        <div class="ai-empty-badge">${state.aiContextScope === 'all' ? AI_SVG.layers : state.aiContextScope === 'note' ? AI_SVG.fileText : AI_SVG.sparkle}<span>${escapeHtml(scopeLine)}</span></div>
        <p class="ai-empty-title">Чем помочь по Spirebound?</p>
        <p class="ai-empty-sub">Gemini видит все заметки и правки команды, а также умеет предлагать точечные изменения и новые заметки — они применяются только после вашего подтверждения.</p>
        <div class="ai-chips">
          <button type="button" class="ai-chip" data-ai-preset="Придумай 4 новых игровых режима для Spirebound (Порча — очистка окрестностей Шпиля, ТД, Рейд мировых боссов и ещё один оригинальный) и предложи правку, чтобы добавить их в заметку Game Idea">
            ${AI_SVG.edit}
            <span>Дополнить Game Idea режимами</span>
          </button>
          <button type="button" class="ai-chip" data-ai-preset="Проанализируй все заметки сайта Spirebound и найди слабые места, пробелы в механиках или идеи, которые стоит связать между собой">
            ${AI_SVG.search}
            <span>Разбор всей базы сайта</span>
          </button>
          <button type="button" class="ai-chip" data-ai-preset="Проработай систему Фласок под 4-слойную систему реликвий и предложи правку для заметки Relics & Synergies">
            ${AI_SVG.sparkle}
            <span>Дописать Фласки в заметку</span>
          </button>
          <button type="button" class="ai-chip" data-ai-preset="Спроектируй модульную архитектуру и рабочий пример кода Luau для Roblox по текущей открытой заметке с учётом остальных систем сайта">
            ${AI_SVG.code}
            <span>Архитектура Luau для Roblox</span>
          </button>
        </div>
      </div>
    `;
    return;
  }

  el.aiChatMessages.innerHTML = state.aiMessages
    .map((m, idx) => {
      const timeStr = m.ts
        ? new Date(m.ts).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })
        : '';

      if (m.role === 'user') {
        return `
          <div class="chat-msg user" data-msg-idx="${idx}">
            <div class="chat-msg-head">
              <span>${escapeHtml(m.author || state.user?.name || 'Вы')}</span>
              <span>${timeStr}</span>
            </div>
            <div class="chat-bubble">${escapeHtml(m.text)}</div>
          </div>
        `;
      }

      const modelMeta = AI_TEXT_MODEL_META[m.model];
      const isDeepSeek = modelMeta?.provider === 'opencode';
      const brandName = isDeepSeek ? 'DeepSeek' : 'Gemini';
      const brandIcon = isDeepSeek ? AI_SVG.layers : AI_SVG.sparkle;
      const brandCls = isDeepSeek ? 'chat-head-brand deepseek' : 'chat-head-brand';
      const modelChip = modelMeta ? `<span class="chat-head-chip">${escapeHtml(modelMeta.short)}</span>` : '';
      const ctxChip = m.contextLabel ? `<span class="chat-head-chip">${escapeHtml(m.contextLabel)}</span>` : '';

      if (m.error) {
        return `
          <div class="chat-msg assistant" data-msg-idx="${idx}">
            <div class="chat-msg-head">
              <span class="${brandCls}">${brandIcon}<span>${brandName}</span></span>
              ${modelChip}
              <span>${timeStr}</span>
            </div>
            <div class="chat-bubble error">${AI_SVG.alert}<span>${escapeHtml(m.error)}</span></div>
            <div class="chat-msg-actions">
              <button type="button" class="chat-act-btn" data-retry-msg="${idx}">${AI_SVG.refresh}<span>Повторить</span></button>
            </div>
          </div>
        `;
      }

      let bodyHtml;
      let hasEdits = false;
      let pendingEditsCount = 0;

      if (!m.text) {
        bodyHtml = `<div class="chat-streaming-status"><span class="status-dot status-dot-sync"></span><span>${escapeHtml(m.status || 'Печатает...')}</span></div>`;
      } else {
        const parsed = parseAiMessageSegments(m.text);
        hasEdits = parsed.edits.length > 0;
        pendingEditsCount = parsed.edits.filter(
          (_e, eIdx) => !m.editStates?.[eIdx] || m.editStates[eIdx].status === 'pending'
        ).length;

        bodyHtml = parsed.segments
          .map((seg) => {
            if (seg.type === 'markdown') {
              return renderMarkdown(seg.text, state.notes);
            }
            if (seg.type === 'edit-streaming') {
              return `<div class="ai-edit-card streaming"><span class="status-dot status-dot-sync"></span><span>Готовлю правку заметки...</span></div>`;
            }
            if (seg.type === 'edit') {
              return renderAiEditCardHtml(m, idx, seg.editIdx, seg.proposal);
            }
            return '';
          })
          .join('');

        if (!m.streaming && pendingEditsCount > 1) {
          bodyHtml += `
            <div class="ai-batch-bar">
              <span>Предложено правок: <strong>${pendingEditsCount}</strong></span>
              <button type="button" class="ai-edit-approve-btn" data-apply-all-edits="${idx}">${AI_SVG.check}<span>Применить все (${pendingEditsCount})</span></button>
            </div>
          `;
        }

        if (m.streaming) {
          bodyHtml += '<span class="chat-cursor"></span>';
        }
      }

      const actionsHtml =
        !m.streaming && m.text
          ? `<div class="chat-msg-actions">
              ${!hasEdits ? `<button type="button" class="chat-act-btn primary" data-insert-msg="${idx}">${AI_SVG.filePlus}<span>В заметку</span></button>` : ''}
              <button type="button" class="chat-act-btn" data-copy-msg="${idx}">${AI_SVG.copy}<span>Копировать</span></button>
            </div>`
          : '';

      return `
        <div class="chat-msg assistant" data-msg-idx="${idx}">
          <div class="chat-msg-head">
            <span class="${brandCls}">${brandIcon}<span>${brandName}</span></span>
            ${modelChip}
            ${ctxChip}
            <span>${timeStr}</span>
          </div>
          <div class="chat-bubble md-preview">${bodyHtml}</div>
          ${actionsHtml}
        </div>
      `;
    })
    .join('');

  if (scrollToBottom) {
    el.aiChatMessages.scrollTop = el.aiChatMessages.scrollHeight;
  }
}

function renderAiArtGallery() {
  if (!state.aiArtGallery.length) {
    el.aiArtGallery.innerHTML =
      '<div class="empty-muted" style="padding:8px 2px">Здесь появятся сгенерированные концепт-арты этой сессии. Можно запускать прямо из папки «Промпты» кнопкой «✦ Сгенерировать арт».</div>';
    return;
  }
  el.aiArtGallery.innerHTML = state.aiArtGallery
    .map(
      (item, idx) => `
        <div class="ai-art-card">
          <img class="ai-generated-img" src="${item.url}" alt="Концепт-арт Spirebound" />
          <div class="ai-art-caption">${escapeHtml(item.prompt)}</div>
          <div class="ai-result-actions">
            <button type="button" class="btn-ghost" data-del-art="${idx}">Удалить</button>
            <button type="button" class="btn-primary" data-dl-art="${idx}">Скачать PNG</button>
          </div>
        </div>
      `
    )
    .join('');
}

async function openAiModal({ tab = 'chat', imagePrompt = '', autoGenerate = false } = {}) {
  setAiTab(tab);
  syncAiModelUi();
  syncAiImageModelUi();
  updateAiContextBadge();
  renderAiChatMessages(true);
  renderAiArtGallery();
  el.aiDrawer.classList.remove('hidden');

  if (imagePrompt) {
    el.aiImagePromptInput.value = imagePrompt.trim();
  }

  try {
    const status = await api.aiStatus();
    state.aiConfigured = Boolean(status.geminiConfigured ?? status.configured);
    state.aiOpencodeConfigured = Boolean(status.opencodeConfigured);
    updateAiKeyBannerVisibility();
    const hasGeminiKey = state.aiConfigured || Boolean(getSessionAiKey());
    if (autoGenerate && hasGeminiKey && imagePrompt) {
      runAiImageGeneration();
    }
  } catch {
    updateAiKeyBannerVisibility();
  }

  if (tab === 'chat') el.aiChatInput.focus();
  else if (!autoGenerate) el.aiImagePromptInput.focus();
}

function setStreamingUi(streaming) {
  state.aiStreaming = streaming;
  el.aiChatSendBtn.classList.toggle('hidden', streaming);
  el.aiChatStopBtn.classList.toggle('hidden', !streaming);
  el.aiChatInput.disabled = streaming;
}

async function sendAiChatMessage(overridePrompt = '') {
  if (state.aiStreaming) return;
  const prompt = (overridePrompt || el.aiChatInput.value).trim();
  if (!prompt) return;

  closeAllAiDropdowns();
  el.aiChatInput.value = '';
  el.aiChatInput.style.height = 'auto';

  const priorHistory = state.aiMessages
    .filter((m) => !m.error && m.text)
    .map((m) => ({ role: m.role, text: m.text }));

  const ctxInfo = getContextSummaryInfo();
  const userMsg = {
    role: 'user',
    author: state.user?.name || 'Вы',
    text: prompt,
    ts: Date.now()
  };
  const assistantMsg = {
    role: 'assistant',
    model: state.aiTextModel,
    contextLabel: ctxInfo.badge,
    text: '',
    status: state.aiContextScope === 'all' ? 'Читаю все заметки сайта...' : 'Подключение к Gemini...',
    streaming: true,
    ts: Date.now()
  };

  state.aiMessages.push(userMsg, assistantMsg);
  renderAiChatMessages(true);
  setStreamingUi(true);

  const controller = new AbortController();
  state.aiAbortController = controller;
  const note = getActiveNote();

  let rafScheduled = false;
  const scheduleRender = () => {
    if (rafScheduled) return;
    rafScheduled = true;
    requestAnimationFrame(() => {
      rafScheduled = false;
      renderAiChatMessages(true);
    });
  };

  if (!state.aiChatSessionId) state.aiChatSessionId = generateChatSessionId();

  let receivedDone = false;
  try {
    await api.aiChatStream(
      {
        prompt,
        model: state.aiTextModel,
        previousInteractionId: state.aiInteractionId,
        chatSessionId: state.aiChatSessionId,
        history: priorHistory,
        contextScope: state.aiContextScope,
        includePrompts: state.aiIncludePrompts,
        includeUnsaved: state.aiIncludeUnsaved,
        allowEdits: state.aiAllowEdits,
        contextVaultVersion: state.aiContextVaultVersion,
        contextKey: state.aiContextKey,
        noteId: note?.id || '',
        noteTitle: note?.title || '',
        noteContent: note?.content || ''
      },
      {
        sessionKey: getSessionAiKey(),
        opencodeKey: getSessionOpenCodeKey(),
        signal: controller.signal,
        onEvent: (ev) => {
          if (ev.type === 'status' && ev.text) {
            assistantMsg.status = ev.text;
            scheduleRender();
          } else if (ev.type === 'delta' && ev.text) {
            assistantMsg.text += ev.text;
            scheduleRender();
          } else if (ev.type === 'error') {
            assistantMsg.error = ev.error || 'Ошибка ответа Gemini';
          } else if (ev.type === 'done') {
            receivedDone = true;
            if (ev.interactionId) state.aiInteractionId = ev.interactionId;
            if (Number.isFinite(ev.contextVaultVersion)) {
              state.aiContextVaultVersion = ev.contextVaultVersion;
            }
            if (typeof ev.contextKey === 'string') {
              state.aiContextKey = ev.contextKey;
            }
            if (ev.contextScope === 'all' && ev.contextNotesCount > 0) {
              assistantMsg.contextLabel = `Весь сайт · ${ev.contextNotesCount} зам.`;
            }
          }
        }
      }
    );

    if (!assistantMsg.text && !assistantMsg.error) {
      assistantMsg.error = receivedDone
        ? 'Пустой ответ от модели. Нажмите «Повторить» или переключите модель.'
        : 'Соединение прервалось до завершения ответа (лимит времени сервера). Попробуйте «DeepSeek V4.1 Flash» / «3.5 Flash-Lite» или нажмите «Повторить».';
    }
  } catch (err) {
    if (err.name === 'AbortError') {
      if (!assistantMsg.text) assistantMsg.text = '*(генерация остановлена)*';
    } else {
      assistantMsg.error = err.message || 'Ошибка соединения с AI';
    }
  } finally {
    assistantMsg.streaming = false;
    state.aiAbortController = null;
    setStreamingUi(false);
    saveAiChatHistory();
    renderAiChatMessages(true);
    el.aiChatInput.focus();
  }
}

async function runAiImageGeneration() {
  const prompt = el.aiImagePromptInput.value.trim();
  if (!prompt) return;
  closeAllAiDropdowns();
  el.aiImageError.classList.add('hidden');
  el.aiImageGenBtn.disabled = true;
  el.aiImageGenBtn.querySelector('span').textContent = 'Генерация...';

  try {
    const res = await api.aiGenerate(
      {
        mode: 'image',
        prompt,
        model: state.aiImageModel,
        aspectRatio: state.aiAspectRatio
      },
      getSessionAiKey()
    );
    state.aiArtGallery.unshift({
      url: res.imageDataUrl,
      prompt,
      model: res.model,
      ts: Date.now()
    });
    renderAiArtGallery();
    showToast('Арт сгенерирован!');
  } catch (err) {
    el.aiImageError.textContent = err.message || 'Ошибка генерации изображения';
    el.aiImageError.classList.remove('hidden');
  } finally {
    el.aiImageGenBtn.disabled = false;
    el.aiImageGenBtn.querySelector('span').textContent = 'Создать';
  }
}

loadAiPrefs();
loadAiChatHistory();
syncAiModelUi();
syncAiImageModelUi();

// Custom Dropdown Triggers & Option Handlers
el.aiModelDropdownBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  toggleAiDropdown(el.aiModelDropdown, el.aiModelDropdownBtn, el.aiModelMenu);
});

el.aiModelMenu.addEventListener('click', (e) => {
  const opt = e.target.closest('[data-text-model]');
  if (!opt) return;
  const nextModel = opt.dataset.textModel;
  if (nextModel && nextModel !== state.aiTextModel) {
    state.aiTextModel = nextModel;
    state.aiInteractionId = null; // cleanly transfer full history on model change
    saveAiPrefs();
    syncAiModelUi();
    updateAiKeyBannerVisibility();
  }
  closeAllAiDropdowns();
});

el.aiContextDropdownBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  updateAiContextBadge();
  toggleAiDropdown(el.aiContextDropdown, el.aiContextDropdownBtn, el.aiContextMenu);
});

el.aiContextMenu.addEventListener('click', (e) => {
  e.stopPropagation();
  const opt = e.target.closest('[data-context-scope]');
  if (opt) {
    state.aiContextScope = opt.dataset.contextScope;
    saveAiPrefs();
    updateAiContextBadge();
    closeAllAiDropdowns();
  }
});

el.aiIncludePromptsCheck.addEventListener('change', () => {
  state.aiIncludePrompts = el.aiIncludePromptsCheck.checked;
  saveAiPrefs();
  updateAiContextBadge();
});

el.aiIncludeUnsavedCheck.addEventListener('change', () => {
  state.aiIncludeUnsaved = el.aiIncludeUnsavedCheck.checked;
  saveAiPrefs();
  updateAiContextBadge();
});

el.aiAllowEditsCheck.addEventListener('change', () => {
  state.aiAllowEdits = el.aiAllowEditsCheck.checked;
  saveAiPrefs();
  showToast(
    state.aiAllowEdits
      ? 'ИИ может предлагать правки (с подтверждением)'
      : 'ИИ в режиме «только чтение»'
  );
});

el.aiImageModelDropdownBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  toggleAiDropdown(el.aiImageModelDropdown, el.aiImageModelDropdownBtn, el.aiImageModelMenu);
});

el.aiImageModelMenu.addEventListener('click', (e) => {
  const opt = e.target.closest('[data-image-model]');
  if (!opt) return;
  state.aiImageModel = opt.dataset.imageModel;
  saveAiPrefs();
  syncAiImageModelUi();
  closeAllAiDropdowns();
});

document.addEventListener('click', (e) => {
  if (!e.target.closest('.ai-dropdown')) {
    closeAllAiDropdowns();
  }
});

el.aiStudioBtn.addEventListener('click', () => {
  if (!el.aiDrawer.classList.contains('hidden')) {
    closeAllAiDropdowns();
    el.aiDrawer.classList.add('hidden');
  } else {
    openAiModal({ tab: 'chat' });
  }
});
el.closeAiDrawerBtn.addEventListener('click', () => {
  closeAllAiDropdowns();
  el.aiDrawer.classList.add('hidden');
});
el.aiWideToggleBtn.addEventListener('click', () => el.aiDrawer.classList.toggle('wide'));
el.aiNewChatBtn.addEventListener('click', () => {
  if (state.aiAbortController) state.aiAbortController.abort();
  state.aiMessages = [];
  state.aiInteractionId = null;
  state.aiContextVaultVersion = null;
  state.aiContextKey = '';
  state.aiChatSessionId = generateChatSessionId();
  saveAiChatHistory();
  renderAiChatMessages(true);
  el.aiChatInput.focus();
  showToast('Начат новый диалог');
});

document.querySelectorAll('.ai-tab').forEach((btn) => {
  btn.addEventListener('click', () => setAiTab(btn.dataset.aiTab));
});

document.querySelectorAll('.ai-ratio-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    state.aiAspectRatio = btn.dataset.ratio;
    document.querySelectorAll('.ai-ratio-btn').forEach((b) =>
      b.classList.toggle('active', b === btn)
    );
  });
});

el.saveSessionKeyBtn.addEventListener('click', () => {
  const k = el.aiSessionKeyInput.value.trim();
  if (!k) return;
  const provider = getActiveAiProvider();
  if (provider === 'opencode' || k.startsWith('oc_sk_')) {
    sessionStorage.setItem(SESSION_OPENCODE_KEY, k);
    showToast('Ключ OpenCode Go применён для текущей сессии браузера');
  } else {
    sessionStorage.setItem(SESSION_AI_KEY, k);
    showToast('Ключ Gemini применён для текущей сессии браузера');
  }
  el.aiSessionKeyInput.value = '';
  updateAiKeyBannerVisibility();
});

el.aiChatSendBtn.addEventListener('click', () => sendAiChatMessage());
el.aiChatStopBtn.addEventListener('click', () => state.aiAbortController?.abort());

el.aiChatInput.addEventListener('input', () => {
  el.aiChatInput.style.height = 'auto';
  el.aiChatInput.style.height = Math.min(140, el.aiChatInput.scrollHeight) + 'px';
});
el.aiChatInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    sendAiChatMessage();
  }
});

// Delegated clicks inside Chat Messages (starter chips, edit approvals, + В заметку, Копировать, Повторить, [[wikilinks]])
el.aiChatMessages.addEventListener('click', async (e) => {
  const applyEditBtn = e.target.closest('[data-apply-edit]');
  if (applyEditBtn) {
    const [mIdx, eIdx] = applyEditBtn.dataset.applyEdit.split(':').map(Number);
    applyEditBtn.disabled = true;
    await applyAiEditProposal(mIdx, eIdx);
    return;
  }

  const applyAllBtn = e.target.closest('[data-apply-all-edits]');
  if (applyAllBtn) {
    const mIdx = Number(applyAllBtn.dataset.applyAllEdits);
    const msg = state.aiMessages[mIdx];
    if (!msg?.text) return;
    applyAllBtn.disabled = true;
    const { edits } = parseAiMessageSegments(msg.text);
    let appliedCount = 0;
    for (let i = 0; i < edits.length; i++) {
      if (!msg.editStates?.[i] || msg.editStates[i].status === 'pending') {
        const ok = await applyAiEditProposal(mIdx, i, { silentToast: true });
        if (ok) appliedCount++;
      }
    }
    if (appliedCount > 0) showToast(`Применено правок: ${appliedCount}`);
    return;
  }

  const rejectEditBtn = e.target.closest('[data-reject-edit]');
  if (rejectEditBtn) {
    const [mIdx, eIdx] = rejectEditBtn.dataset.rejectEdit.split(':').map(Number);
    const msg = state.aiMessages[mIdx];
    if (msg) {
      msg.editStates = msg.editStates || {};
      msg.editStates[eIdx] = { status: 'rejected' };
      saveAiChatHistory();
      renderAiChatMessages(false);
    }
    return;
  }

  const restoreEditBtn = e.target.closest('[data-restore-edit]');
  if (restoreEditBtn) {
    const [mIdx, eIdx] = restoreEditBtn.dataset.restoreEdit.split(':').map(Number);
    const msg = state.aiMessages[mIdx];
    if (msg?.editStates?.[eIdx]) {
      msg.editStates[eIdx] = { status: 'pending' };
      saveAiChatHistory();
      renderAiChatMessages(false);
    }
    return;
  }

  const rollbackBtn = e.target.closest('[data-rollback-edit]');
  if (rollbackBtn) {
    const [mIdx, eIdx] = rollbackBtn.dataset.rollbackEdit.split(':').map(Number);
    rollbackBtn.disabled = true;
    await rollbackAiEditProposal(mIdx, eIdx);
    return;
  }

  const openEditNoteBtn = e.target.closest('[data-open-edit-note]');
  if (openEditNoteBtn) {
    const [mIdx, eIdx] = openEditNoteBtn.dataset.openEditNote.split(':').map(Number);
    const msg = state.aiMessages[mIdx];
    if (!msg?.text) return;
    const st = msg.editStates?.[eIdx];
    if (st?.appliedNoteId) {
      const n = state.notes.find((x) => x.id === st.appliedNoteId);
      if (n) {
        selectNote(n.id);
        return;
      }
    }
    const { edits } = parseAiMessageSegments(msg.text);
    const proposal = edits[eIdx];
    if (proposal) {
      const target = findNoteForEdit(proposal);
      if (target) selectNote(target.id);
      else showToast(`Заметка «${proposal.noteTitle}» ещё не создана`);
    }
    return;
  }

  const chip = e.target.closest('[data-ai-preset]');
  if (chip) {
    sendAiChatMessage(chip.dataset.aiPreset);
    return;
  }

  const retryBtn = e.target.closest('[data-retry-msg]');
  if (retryBtn) {
    const idx = Number(retryBtn.dataset.retryMsg);
    const prevUser = state.aiMessages[idx - 1];
    if (prevUser?.role === 'user' && prevUser.text) {
      const retryPrompt = prevUser.text;
      state.aiMessages.splice(idx - 1, 2);
      renderAiChatMessages(true);
      sendAiChatMessage(retryPrompt);
    }
    return;
  }

  const copyCodeBtn = e.target.closest('[data-copy-code]');
  if (copyCodeBtn) {
    const codeText = copyCodeBtn.closest('.code-wrap')?.querySelector('code')?.textContent || '';
    navigator.clipboard?.writeText(codeText).then(() => showToast('Код скопирован')).catch(() => {});
    return;
  }

  const copyBtn = e.target.closest('[data-copy-msg]');
  if (copyBtn) {
    const msg = state.aiMessages[Number(copyBtn.dataset.copyMsg)];
    if (msg?.text) {
      navigator.clipboard
        ?.writeText(msg.text)
        .then(() => {
          copyBtn.classList.add('copied');
          copyBtn.innerHTML = `${AI_SVG.check}<span>Скопировано</span>`;
          setTimeout(() => {
            copyBtn.classList.remove('copied');
            copyBtn.innerHTML = `${AI_SVG.copy}<span>Копировать</span>`;
          }, 1500);
        })
        .catch(() => {});
    }
    return;
  }

  const insertBtn = e.target.closest('[data-insert-msg]');
  if (insertBtn) {
    const msg = state.aiMessages[Number(insertBtn.dataset.insertMsg)];
    const note = getActiveNote();
    if (!note || !msg?.text) return;
    const prevContent = note.content;
    pushUndoSnapshot(note, true);
    const trimmed = (note.content || '').replace(/\s+$/, '');
    note.content = trimmed ? `${trimmed}\n\n${msg.text}` : msg.text;
    note.updatedAt = Date.now();
    el.markdownEditor.value = note.content;
    renderAll(false);
    state.dirtyNoteId = note.id;
    flushPendingSave('edited', {
      logActivity: true,
      diffBaseContent: prevContent,
      diffBaseTitle: note.title
    });
    showToast(`Добавлено в «${note.title}» • Ctrl+Z отмена`);
    return;
  }

  const wl = e.target.closest('[data-wikilink]');
  if (wl) {
    e.preventDefault();
    openOrCreateNoteByTitle(wl.dataset.wikilink, wl.textContent.trim());
  }
});

// Art gallery actions
el.aiImageGenBtn.addEventListener('click', runAiImageGeneration);
el.aiArtGallery.addEventListener('click', (e) => {
  const dlBtn = e.target.closest('[data-dl-art]');
  if (dlBtn) {
    const item = state.aiArtGallery[Number(dlBtn.dataset.dlArt)];
    if (!item) return;
    const a = document.createElement('a');
    a.href = item.url;
    a.download = `spirebound-art-${item.ts}.png`;
    a.click();
    return;
  }
  const delBtn = e.target.closest('[data-del-art]');
  if (delBtn) {
    state.aiArtGallery.splice(Number(delBtn.dataset.delArt), 1);
    renderAiArtGallery();
  }
});

// Resume instant sync when user switches back to this browser tab
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && state.user) {
    state.lastUserActiveTs = Date.now();
    runSyncNow();
  }
});

window.addEventListener('resize', () => graph?.resize());

initAuth();

document.getElementById('formattingToolbar').addEventListener('mousedown', (e) => e.preventDefault());

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && treeDrag.active) { e.preventDefault(); e.stopPropagation(); stopTreeDrag(false); }
}, true);

treeMenu(el.folderTree, {
  find: (id) => state.notes.find((n) => n.id === id),
  open: (id) => selectNote(id),
  rename: (id) => { selectNote(id); el.noteTitleInput.focus(); el.noteTitleInput.select(); },
  duplicate: (n) => createNoteImmediate(`${n.title} (копия)`, n.folder || '', n.content),
  create: (folder) => { openNewNoteModal(); el.newNoteFolderInput.value = folder; },
  remove: (id) => askDeleteNote(id),
  toast: showToast,
  renameFolder: (path) => renameFolder(folderApp, path),
  deleteFolder: (path) => deleteFolder(folderApp, path)
});
const folderApp = {
  notes: () => state.notes,
  toast: showToast,
  confirm: openConfirm,
  forget: (id) => {
    state.notes = state.notes.filter((n) => n.id !== id);
    if (state.dirtyNoteId === id) state.dirtyNoteId = null;
    if (state.activeNoteId === id) state.activeNoteId = state.notes[0]?.id || null;
  },
  refresh: () => { persistLocalCache(); renderAll(false); runSyncNow(); }
};
