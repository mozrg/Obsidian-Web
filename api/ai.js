import { getSessionFromRequest } from './_lib/auth.js';
import { getVaultData } from './_lib/store.js';

export const maxDuration = 120;

const GEMINI_INTERACTIONS_URL = 'https://generativelanguage.googleapis.com/v1/interactions';

const ALLOWED_TEXT_MODELS = new Set([
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-helium',
  'gemini-4-neon'
]);

const ALLOWED_IMAGE_MODELS = new Set([
  'gemini-nano-banana-2.1',
  'gemini-3.1-flash-lite-image',
  'gemini-nano-banana-3'
]);

const ALLOWED_RATIOS = new Set(['1:1', '3:4', '4:3', '16:9', '9:16']);
const ALLOWED_SCOPES = new Set(['all', 'note', 'none']);

const MAX_FULL_VAULT_CHARS = 220_000;
const MAX_SINGLE_NOTE_CHARS = 24_000;

const BASE_SYSTEM_INSTRUCTION =
  'Ты — ведущий геймдизайнер и технический ассистент проекта Spirebound (кооперативный 3D action-roguelike в Roblox в сеттинге мрачного средневекового фольклора и высокого фэнтези). У тебя есть доступ к полной живой базе знаний сайта Obsidian Web (все заметки проекта, системы, классы, реликвии, промпты, баги и журнал). Всегда опирайся на реальные заметки и свежие правки команды из контекста, находи связи между системами и ссылайся на заметки через [[Название заметки]]. Отвечай по-русски, живо, конкретно и структурированно в Obsidian Markdown (списки, таблицы, callout-блоки, код Luau). Без лишней воды.';

const EDIT_CAPABILITY_INSTRUCTION = `

ВОЗМОЖНОСТЬ РЕДАКТИРОВАНИЯ ЗАМЕТОК (ТОЛЬКО С РАЗРЕШЕНИЯ ПОЛЬЗОВАТЕЛЯ):
Когда пользователь просит отредактировать, дополнить, исправить, удалить фрагмент или создать заметку (или прямо просит записать идеи в базу), кратко объясни изменение и добавь в ответ один или несколько блоков формата:
\`\`\`spirebound-edit
{
  "action": "replace" | "append" | "create" | "rewrite",
  "noteTitle": "Точное название заметки из оглавления сайта (или название новой заметки)",
  "folder": "Папка (только для action=create, например Spirebound/Systems или Промпты)",
  "summary": "Короткое описание правки на русском (до 80 символов)",
  "find": "ТОЧНЫЙ дословный фрагмент из существующей заметки (только для action=replace, 1–6 строк чтобы однозначно совпал)",
  "replace": "Новый текст вместо find (только для action=replace; пустая строка \\"\\" удаляет фрагмент)",
  "content": "Готовый Obsidian Markdown (для action=append, create или rewrite)"
}
\`\`\`
Правила для блоков spirebound-edit:
1. Внутри блока \`\`\`spirebound-edit пиши ТОЛЬКО валидный JSON (экранируй переносы строк как \\n и кавычки как \\").
2. Для изменения существующей заметки всегда предпочитай точечный "replace" или "append", а "rewrite" используй только если тебя явно попросили переписать заметку целиком.
3. Никогда не говори, что правка уже применена — пользователь увидит карточку с diff и нажмёт «Применить».
4. Если пользователь просто общается или задаёт вопрос без просьбы что-то менять/записывать в заметки — НЕ добавляй блоки spirebound-edit.`;

function jsonResponse(status, data) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-cache, no-store, no-transform, max-age=0'
    }
  });
}

function authenticateWebRequest(request) {
  const cookie = request.headers.get('cookie') || '';
  return getSessionFromRequest({ headers: { cookie } });
}

function resolveApiKey(request) {
  const envKey = (process.env.GEMINI_API_KEY || '').trim();
  if (envKey) return { key: envKey, source: 'env' };

  const headerKey = (request.headers.get('x-gemini-key') || '').trim();
  if (headerKey) return { key: headerKey, source: 'session' };

  return { key: '', source: 'none' };
}

function extractInteractionOutputs(data) {
  const texts = [];
  const images = [];

  for (const step of data?.steps || []) {
    if (step.type !== 'model_output') continue;
    for (const part of step.content || []) {
      if (part.type === 'text' && part.text) {
        texts.push(part.text);
      } else if (part.type === 'image' && part.data) {
        images.push({
          mimeType: part.mime_type || 'image/png',
          data: part.data
        });
      }
    }
  }

  return {
    text: texts.join('\n').trim(),
    image: images[images.length - 1] || null
  };
}

function buildFullVaultContext({
  vaultNotes,
  vaultVersion,
  activeNoteId,
  activeNoteTitle,
  activeNoteContent,
  includePrompts,
  includeUnsaved
}) {
  let matchedActive = false;
  const merged = (vaultNotes || []).map((n) => {
    const isMatch =
      (activeNoteId && n.id === activeNoteId) ||
      (!matchedActive && activeNoteTitle && n.title === activeNoteTitle);
    if (isMatch) {
      matchedActive = true;
      if (includeUnsaved && typeof activeNoteContent === 'string' && activeNoteContent.length > 0) {
        return {
          ...n,
          title: activeNoteTitle || n.title,
          content: activeNoteContent,
          _isActive: true
        };
      }
      return { ...n, _isActive: true };
    }
    return n;
  });

  if (
    !matchedActive &&
    includeUnsaved &&
    activeNoteTitle &&
    typeof activeNoteContent === 'string' &&
    activeNoteContent.length > 0
  ) {
    merged.push({
      id: activeNoteId || '__unsaved_open__',
      title: activeNoteTitle,
      folder: '',
      content: activeNoteContent,
      _isActive: true
    });
  }

  const filtered = merged.filter((n) => {
    if (
      !includePrompts &&
      (n.folder === 'Промпты' || String(n.folder || '').startsWith('Промпты/'))
    ) {
      return false;
    }
    return true;
  });

  // Put active note at the very end so it is freshest in attention and never truncated
  const ordered = [
    ...filtered.filter((n) => !n._isActive),
    ...filtered.filter((n) => n._isActive)
  ];

  const tocLines = ordered.map((n) => {
    const loc = n.folder ? `${n.folder}/${n.title}` : n.title;
    const marker = n._isActive ? ' [ОТКРЫТА СЕЙЧАС]' : '';
    return `- ${loc}${marker}`;
  });

  const sections = [];
  let usedChars = 0;

  const activeNote = ordered.find((n) => n._isActive);
  const activeReserve = activeNote
    ? Math.min(MAX_SINGLE_NOTE_CHARS, (activeNote.content || '').length + 200)
    : 0;
  const nonActiveBudget = Math.max(40_000, MAX_FULL_VAULT_CHARS - activeReserve);

  for (const n of ordered) {
    const isActive = Boolean(n._isActive);
    const header = `\n=== ЗАМЕТКА: «${n.title}»${n.folder ? ` (папка: ${n.folder})` : ' (корень)'}${isActive ? ' [ОТКРЫТА СЕЙЧАС]' : ''} ===\n`;
    const body = String(n.content || '').trim();
    const limit = isActive ? MAX_FULL_VAULT_CHARS - usedChars : nonActiveBudget - usedChars;

    if (limit <= 120) {
      sections.push(`${header}[Содержимое сокращено из-за лимита контекста]`);
      continue;
    }

    const slice = body.length > limit ? `${body.slice(0, limit)}\n...[сокращено]` : body;
    sections.push(`${header}${slice}`);
    usedChars += header.length + slice.length;
  }

  return {
    text: `[ПОЛНЫЙ КОНТЕКСТ САЙТА SPIREBOUND • версия v${vaultVersion} • заметок: ${ordered.length}]\nОглавление всех заметок:\n${tocLines.join('\n')}\n${sections.join('\n')}\n[КОНЕЦ БАЗЫ ЗНАНИЙ САЙТА]`,
    notesCount: ordered.length
  };
}

function buildSingleNoteContext({ noteTitle, noteContent }) {
  if (!noteContent) return '';
  return `[Контекст открытой заметки «${noteTitle || 'Без названия'}»]\n${noteContent.slice(0, MAX_SINGLE_NOTE_CHARS)}\n[Конец контекста заметки]`;
}

function buildHistoryTranscript(history, userName) {
  if (!Array.isArray(history) || history.length === 0) return '';
  const recent = history.slice(-12);
  const transcript = recent
    .map((m) => {
      const who = m.role === 'user' ? userName || 'Пользователь' : 'Ассистент';
      return `${who}: ${String(m.text || '').slice(0, 3000)}`;
    })
    .join('\n\n');
  return `[Предыдущие сообщения диалога]\n${transcript}\n[Конец истории]`;
}

function handleStreamingChat(request, session, body, key) {
  const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
  if (!prompt) {
    return jsonResponse(400, { error: 'Введите сообщение' });
  }

  const model = ALLOWED_TEXT_MODELS.has(body.model) ? body.model : 'gemini-3.5-flash-lite';
  const prevId =
    typeof body.previousInteractionId === 'string' && body.previousInteractionId.trim()
      ? body.previousInteractionId.trim()
      : null;

  let contextScope = ALLOWED_SCOPES.has(body.contextScope) ? body.contextScope : null;
  if (!contextScope) {
    contextScope = body.includeNoteContext === false ? 'none' : 'all';
  }
  const includePrompts = body.includePrompts !== false;
  const includeUnsaved = body.includeUnsaved !== false;
  const allowEdits = body.allowEdits !== false;
  const systemInstruction = allowEdits
    ? `${BASE_SYSTEM_INSTRUCTION}${EDIT_CAPABILITY_INSTRUCTION}`
    : BASE_SYSTEM_INSTRUCTION;

  const noteId = typeof body.noteId === 'string' ? body.noteId : '';
  const noteTitle = typeof body.noteTitle === 'string' ? body.noteTitle.slice(0, 140) : '';
  const noteContent = typeof body.noteContent === 'string' ? body.noteContent : '';
  const prevContextVersion = Number.isFinite(Number(body.contextVaultVersion))
    ? Number(body.contextVaultVersion)
    : null;
  const prevContextKey = typeof body.contextKey === 'string' ? body.contextKey : '';

  const thinkingLevel =
    model === 'gemini-3.5-flash-lite' || model === 'gemini-3.1-flash-lite' ? 'minimal' : 'low';

  const encoder = new TextEncoder();
  const upstreamAbort = new AbortController();
  let closed = false;
  let heartbeat = null;

  const onReqAbort = () => upstreamAbort.abort();
  request.signal?.addEventListener('abort', onReqAbort, { once: true });

  const stream = new ReadableStream({
    async start(controller) {
      const enqueueRaw = (str) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(str));
        } catch {
          closed = true;
        }
      };
      const sendEvent = (obj) => enqueueRaw(`data: ${JSON.stringify(obj)}\n\n`);
      const finish = () => {
        if (heartbeat) {
          clearInterval(heartbeat);
          heartbeat = null;
        }
        request.signal?.removeEventListener('abort', onReqAbort);
        if (!closed) {
          closed = true;
          try {
            controller.close();
          } catch {
            // already closed
          }
        }
      };

      try {
        let vault = null;
        let contextNotesCount = 0;

        if (contextScope === 'all') {
          sendEvent({ type: 'status', text: 'Читаю все заметки сайта...' });
          try {
            vault = await getVaultData();
          } catch (err) {
            console.error('/api/ai getVaultData error:', err);
            vault = null;
          }
        } else {
          sendEvent({ type: 'status', text: 'Подключение к Gemini...' });
        }

        const currentVaultVersion = vault ? Number(vault.version || 1) : null;
        const currentContextKey = `${contextScope}:${includePrompts ? '1' : '0'}`;

        const composeFullInput = (includeHistory) => {
          const parts = [];
          if (contextScope === 'all' && vault?.notes?.length) {
            const built = buildFullVaultContext({
              vaultNotes: vault.notes,
              vaultVersion: currentVaultVersion,
              activeNoteId: noteId,
              activeNoteTitle: noteTitle,
              activeNoteContent: noteContent,
              includePrompts,
              includeUnsaved
            });
            contextNotesCount = built.notesCount;
            parts.push(built.text);
          } else if (contextScope === 'note' && noteContent) {
            contextNotesCount = 1;
            parts.push(buildSingleNoteContext({ noteTitle, noteContent }));
          }

          if (includeHistory) {
            const hist = buildHistoryTranscript(body.history, session.name);
            if (hist) parts.push(hist);
          }

          parts.push(`Сообщение (${session.name || 'Пользователь'}):\n${prompt}`);
          return parts.join('\n\n');
        };

        let inputText;
        if (prevId) {
          const scopeChanged = prevContextKey && prevContextKey !== currentContextKey;
          const vaultChanged =
            contextScope === 'all' &&
            currentVaultVersion !== null &&
            prevContextVersion !== currentVaultVersion;

          if (scopeChanged || vaultChanged) {
            inputText = composeFullInput(false);
          } else if (contextScope === 'all') {
            const total = vault?.notes
              ? vault.notes.filter((n) => includePrompts || n.folder !== 'Промпты').length
              : 0;
            contextNotesCount = total;
            const openNotePatch =
              includeUnsaved && noteTitle && noteContent
                ? `[Актуальная открытая заметка «${noteTitle}»]\n${noteContent.slice(0, 12_000)}\n\n---\n`
                : noteTitle
                  ? `[Сейчас открыта заметка: «${noteTitle}»]\n\n`
                  : '';
            inputText = `${openNotePatch}${prompt}`;
          } else if (contextScope === 'note' && noteContent) {
            contextNotesCount = 1;
            inputText = `${buildSingleNoteContext({ noteTitle, noteContent })}\n\n---\n${prompt}`;
          } else {
            inputText = prompt;
          }
        } else {
          inputText = composeFullInput(true);
        }

        sendEvent({
          type: 'status',
          text:
            contextScope === 'all' && contextNotesCount > 0
              ? `Анализирую базу (${contextNotesCount} зам.)...`
              : 'Подключение к Gemini...'
        });

        const payload = {
          model,
          system_instruction: systemInstruction,
          input: inputText,
          stream: true,
          store: true,
          generation_config: {
            thinking_level: thinkingLevel
          }
        };
        if (prevId) {
          payload.previous_interaction_id = prevId;
        }

        // Send SSE keep-alive comments while waiting for first token or long pauses
        let lastWriteTs = Date.now();
        heartbeat = setInterval(() => {
          if (!closed && Date.now() - lastWriteTs >= 2400) {
            enqueueRaw(': ping\n\n');
            lastWriteTs = Date.now();
          }
        }, 1200);

        const callUpstream = (reqPayload) =>
          fetch(GEMINI_INTERACTIONS_URL, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-goog-api-key': key
            },
            body: JSON.stringify(reqPayload),
            signal: upstreamAbort.signal
          });

        let upstream = await callUpstream(payload);

        if (!upstream.ok && prevId) {
          const fallbackPayload = {
            ...payload,
            input: composeFullInput(true)
          };
          delete fallbackPayload.previous_interaction_id;
          upstream = await callUpstream(fallbackPayload);
        }

        if (!upstream.ok || !upstream.body) {
          const errRaw = await upstream.text().catch(() => '');
          let msg = `Ошибка Google AI Studio (HTTP ${upstream.status})`;
          try {
            const parsed = JSON.parse(errRaw);
            msg = parsed?.error?.message || parsed?.message || msg;
          } catch {
            if (errRaw) msg = errRaw.slice(0, 240);
          }
          sendEvent({ type: 'error', error: msg });
          sendEvent({ type: 'done', interactionId: null, model });
          finish();
          return;
        }

        const reader = upstream.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let interactionId = null;
        let completed = false;

        const processLine = (rawLine) => {
          const line = rawLine.trim();
          if (!line.startsWith('data:')) return;
          const dataStr = line.slice(5).trim();
          if (!dataStr) return;
          if (dataStr === '[DONE]') {
            completed = true;
            return;
          }

          let ev;
          try {
            ev = JSON.parse(dataStr);
          } catch {
            return;
          }

          if (ev.interaction?.id) {
            interactionId = ev.interaction.id;
          } else if (ev.interaction_id) {
            interactionId = ev.interaction_id;
          }

          if (ev.event_type === 'step.start' && ev.step?.type === 'thought') {
            sendEvent({ type: 'status', text: 'Gemini обдумывает ответ...' });
            lastWriteTs = Date.now();
          } else if (
            (ev.event_type === 'step.delta' || ev.event_type === 'content.delta') &&
            ev.delta
          ) {
            if (ev.delta.type === 'text' && ev.delta.text) {
              sendEvent({ type: 'delta', text: ev.delta.text });
              lastWriteTs = Date.now();
            } else if (ev.delta.type === 'thought_summary' && ev.delta.content?.text) {
              sendEvent({ type: 'status', text: 'Формирую ответ...' });
              lastWriteTs = Date.now();
            }
          } else if (ev.event_type === 'interaction.completed') {
            completed = true;
          } else if (ev.event_type === 'error' || ev.error) {
            const errMsg = ev.error?.message || ev.message || 'Ошибка генерации ответа';
            sendEvent({ type: 'error', error: errMsg });
            lastWriteTs = Date.now();
          }
        };

        while (!closed && !completed) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          const lines = buffer.split('\n');
          buffer = lines.pop() || '';
          for (const rawLine of lines) {
            processLine(rawLine);
            if (completed) break;
          }
        }

        if (!closed && buffer.trim()) {
          for (const rawLine of buffer.split('\n')) {
            processLine(rawLine);
          }
        }

        // Immediately release upstream socket once interaction.completed arrives (don't wait for idle keep-alive!)
        reader.cancel().catch(() => {});

        sendEvent({
          type: 'done',
          interactionId,
          model,
          contextScope,
          contextNotesCount,
          contextVaultVersion: currentVaultVersion,
          contextKey: currentContextKey
        });
      } catch (err) {
        if (err?.name !== 'AbortError' && !closed) {
          console.error('/api/ai stream error:', err);
          sendEvent({ type: 'error', error: 'Поток ответа прерван. Попробуйте ещё раз.' });
          sendEvent({ type: 'done', interactionId: null, model });
        }
      } finally {
        finish();
      }
    },
    cancel() {
      closed = true;
      if (heartbeat) {
        clearInterval(heartbeat);
        heartbeat = null;
      }
      upstreamAbort.abort();
    }
  });

  return new Response(stream, {
    status: 200,
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-store, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no'
    }
  });
}

async function handleImageGeneration(body, key) {
  const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
  if (!prompt) {
    return jsonResponse(400, { error: 'Введите промпт для генерации арта' });
  }

  const model = ALLOWED_IMAGE_MODELS.has(body.model)
    ? body.model
    : 'gemini-nano-banana-2.1';
  const aspectRatio = ALLOWED_RATIOS.has(body.aspectRatio) ? body.aspectRatio : '1:1';

  const payload = {
    model,
    input: prompt.slice(0, 4000),
    response_modalities: ['image'],
    response_format: {
      type: 'image',
      aspect_ratio: aspectRatio
    },
    store: false
  };

  const upstream = await fetch(GEMINI_INTERACTIONS_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': key
    },
    body: JSON.stringify(payload)
  });

  const rawText = await upstream.text();
  let parsed = {};
  try {
    parsed = JSON.parse(rawText);
  } catch {
    parsed = { rawText };
  }

  if (!upstream.ok) {
    const msg =
      parsed?.error?.message ||
      parsed?.message ||
      `Ошибка Google AI Studio (HTTP ${upstream.status})`;
    return jsonResponse(upstream.status === 401 || upstream.status === 403 ? 403 : 502, {
      error: msg
    });
  }

  const { text, image } = extractInteractionOutputs(parsed);
  if (!image?.data) {
    return jsonResponse(502, {
      error: text || 'Модель не вернула изображение. Попробуйте другую модель или уточните промпт.'
    });
  }

  return jsonResponse(200, {
    mode: 'image',
    model,
    imageDataUrl: `data:${image.mimeType};base64,${image.data}`,
    mimeType: image.mimeType,
    text
  });
}

export async function GET(request) {
  const session = authenticateWebRequest(request);
  if (!session) {
    return jsonResponse(401, { error: 'Требуется код доступа' });
  }

  const hasEnvKey = Boolean((process.env.GEMINI_API_KEY || '').trim());
  return jsonResponse(200, {
    configured: hasEnvKey,
    textModels: [
      { id: 'gemini-3.5-flash-lite', label: '3.5 Flash-Lite', desc: 'Быстрый и стабильный по всей базе (~5 сек)' },
      { id: 'gemini-3.1-flash-lite', label: '3.1 Flash-Lite', desc: 'Самые быстрые ответы (~4 сек)' },
      { id: 'gemini-helium', label: 'Gemini Helium', desc: 'Глубокий геймдизайн (дольше думает)' },
      { id: 'gemini-4-neon', label: 'Gemini 4 Neon', desc: 'Макс. анализ и Luau-код (дольше думает)' }
    ],
    imageModels: [
      { id: 'gemini-nano-banana-2.1', label: 'Nano Banana 2.1', desc: 'Оптимальное качество и скорость' },
      { id: 'gemini-3.1-flash-lite-image', label: 'Nano Banana 2 Lite', desc: 'Ультрабыстрые наброски' },
      { id: 'gemini-nano-banana-3', label: 'Nano Banana 3', desc: 'Макс. детализация (Paid)' }
    ]
  });
}

export async function POST(request) {
  const session = authenticateWebRequest(request);
  if (!session) {
    return jsonResponse(401, { error: 'Требуется код доступа' });
  }

  const { key } = resolveApiKey(request);
  if (!key) {
    return jsonResponse(503, {
      code: 'NO_API_KEY',
      error:
        'Ключ Google AI Studio ещё не добавлен. Добавьте GEMINI_API_KEY в Vercel → Settings → Environment Variables и сделайте Redeploy.'
    });
  }

  let body = {};
  try {
    body = await request.json();
  } catch {
    return jsonResponse(400, { error: 'Некорректный JSON-запрос' });
  }

  if (body.mode === 'image') {
    return handleImageGeneration(body, key);
  }
  return handleStreamingChat(request, session, body, key);
}
