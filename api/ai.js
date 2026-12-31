import { readJsonBody, requireAuth, sendJson } from './_lib/auth.js';

const GEMINI_INTERACTIONS_URL = 'https://generativelanguage.googleapis.com/v1/interactions';

const ALLOWED_TEXT_MODELS = new Set([
  'gemini-helium',
  'gemini-3.5-flash-lite',
  'gemini-4-neon'
]);

const ALLOWED_IMAGE_MODELS = new Set([
  'gemini-nano-banana-2.1',
  'gemini-3.1-flash-lite-image',
  'gemini-nano-banana-3'
]);

const ALLOWED_RATIOS = new Set(['1:1', '3:4', '4:3', '16:9', '9:16']);

const SYSTEM_INSTRUCTION =
  'Ты — ведущий геймдизайнер и технический ассистент проекта Spirebound (кооперативный 3D action-roguelike в Roblox в сеттинге мрачного средневекового фольклора и высокого фэнтези: Великий Колокольный Шпиль, Последний Приют, Cult of the Lamb × Binding of Isaac, 8 классов с 3 ветками подклассов). Отвечай по-русски, живо, конкретно и структурированно в Obsidian Markdown (списки, таблицы, [[вики-ссылки]], блоки кода Luau). Без лишней воды.';

function resolveApiKey(req) {
  const envKey = (process.env.GEMINI_API_KEY || '').trim();
  if (envKey) return { key: envKey, source: 'env' };

  const headerKey = (req.headers?.['x-gemini-key'] || '').toString().trim();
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

function buildConversationInput({ prompt, history, noteTitle, noteContent, includeNoteContext, userName }) {
  const parts = [];

  if (includeNoteContext && noteContent) {
    parts.push(
      `[Контекст открытой заметки «${noteTitle || 'Без названия'}»]\n${noteContent.slice(0, 10000)}\n[Конец контекста заметки]`
    );
  }

  if (Array.isArray(history) && history.length > 0) {
    const recent = history.slice(-10);
    const transcript = recent
      .map((m) => {
        const who = m.role === 'user' ? userName || 'Пользователь' : 'Ассистент';
        return `${who}: ${String(m.text || '').slice(0, 2500)}`;
      })
      .join('\n\n');
    parts.push(`[Предыдущие сообщения диалога]\n${transcript}\n[Конец истории]`);
  }

  parts.push(`Новое сообщение (${userName || 'Пользователь'}):\n${prompt}`);
  return parts.join('\n\n');
}

function writeSse(res, obj) {
  if (!res.writableEnded) {
    res.write(`data: ${JSON.stringify(obj)}\n\n`);
  }
}

async function handleStreamingChat(req, res, session, body, key) {
  const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
  if (!prompt) {
    return sendJson(res, 400, { error: 'Введите сообщение' });
  }

  const model = ALLOWED_TEXT_MODELS.has(body.model) ? body.model : 'gemini-helium';
  const prevId =
    typeof body.previousInteractionId === 'string' && body.previousInteractionId.trim()
      ? body.previousInteractionId.trim()
      : null;

  const noteTitle = typeof body.noteTitle === 'string' ? body.noteTitle.slice(0, 140) : '';
  const noteContent = typeof body.noteContent === 'string' ? body.noteContent : '';
  const includeNoteContext = Boolean(body.includeNoteContext);

  const thinkingLevel = model === 'gemini-3.5-flash-lite' ? 'minimal' : 'low';

  let inputText;
  if (prevId) {
    inputText =
      includeNoteContext && noteContent
        ? `[Актуальная заметка «${noteTitle}»]\n${noteContent.slice(0, 8000)}\n\n---\n${prompt}`
        : prompt;
  } else {
    inputText = buildConversationInput({
      prompt,
      history: body.history,
      noteTitle,
      noteContent,
      includeNoteContext,
      userName: session.name
    });
  }

  const payload = {
    model,
    system_instruction: SYSTEM_INSTRUCTION,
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

  // Start SSE stream immediately so Vercel never triggers a 10s TTFB 504 timeout
  res.statusCode = 200;
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();
  writeSse(res, { type: 'status', text: 'Подключение к Gemini...' });

  const upstreamAbort = new AbortController();
  const onClientClose = () => {
    if (!res.writableEnded) upstreamAbort.abort();
  };
  req.on?.('close', onClientClose);

  const callUpstream = async (reqPayload) =>
    fetch(GEMINI_INTERACTIONS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': key
      },
      body: JSON.stringify(reqPayload),
      signal: upstreamAbort.signal
    });

  let upstream;
  try {
    upstream = await callUpstream(payload);

    // If previous_interaction_id expired or mismatched model, automatically retry stateless with history!
    if (!upstream.ok && prevId) {
      const fallbackPayload = {
        ...payload,
        input: buildConversationInput({
          prompt,
          history: body.history,
          noteTitle,
          noteContent,
          includeNoteContext,
          userName: session.name
        })
      };
      delete fallbackPayload.previous_interaction_id;
      upstream = await callUpstream(fallbackPayload);
    }
  } catch (fetchErr) {
    req.off?.('close', onClientClose);
    if (fetchErr?.name === 'AbortError') {
      if (!res.writableEnded) res.end();
      return;
    }
    writeSse(res, { type: 'error', error: 'Не удалось связаться с Google AI Studio' });
    if (!res.writableEnded) res.end();
    return;
  }

  if (!upstream.ok || !upstream.body) {
    req.off?.('close', onClientClose);
    const errRaw = await upstream.text().catch(() => '');
    let msg = `Ошибка Google AI Studio (HTTP ${upstream.status})`;
    try {
      const parsed = JSON.parse(errRaw);
      msg = parsed?.error?.message || parsed?.message || msg;
    } catch {
      if (errRaw) msg = errRaw.slice(0, 240);
    }
    writeSse(res, { type: 'error', error: msg });
    if (!res.writableEnded) res.end();
    return;
  }

  const reader = upstream.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let interactionId = null;

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const lines = buffer.split('\n');
      buffer = lines.pop() || '';

      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line.startsWith('data:')) continue;
        const dataStr = line.slice(5).trim();
        if (!dataStr || dataStr === '[DONE]') continue;

        let ev;
        try {
          ev = JSON.parse(dataStr);
        } catch {
          continue;
        }

        if (ev.interaction?.id) {
          interactionId = ev.interaction.id;
        } else if (ev.interaction_id) {
          interactionId = ev.interaction_id;
        }

        if (ev.event_type === 'step.start' && ev.step?.type === 'thought') {
          writeSse(res, { type: 'status', text: 'Gemini обдумывает ответ...' });
        } else if (ev.event_type === 'step.delta' && ev.delta) {
          if (ev.delta.type === 'text' && ev.delta.text) {
            writeSse(res, { type: 'delta', text: ev.delta.text });
          } else if (ev.delta.type === 'thought_summary' && ev.delta.content?.text) {
            writeSse(res, { type: 'status', text: 'Формирую ответ...' });
          }
        } else if (ev.event_type === 'error' || ev.error) {
          const errMsg = ev.error?.message || ev.message || 'Ошибка генерации ответа';
          writeSse(res, { type: 'error', error: errMsg });
        }
      }
    }
  } catch (streamErr) {
    if (streamErr?.name !== 'AbortError') {
      console.error('/api/ai stream error:', streamErr);
      writeSse(res, { type: 'error', error: 'Поток ответа прерван. Попробуйте ещё раз.' });
    }
  } finally {
    req.off?.('close', onClientClose);
  }

  writeSse(res, { type: 'done', interactionId, model });
  if (!res.writableEnded) res.end();
}

async function handleImageGeneration(req, res, body, key) {
  const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
  if (!prompt) {
    return sendJson(res, 400, { error: 'Введите промпт для генерации арта' });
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
    return sendJson(res, upstream.status === 401 || upstream.status === 403 ? 403 : 502, {
      error: msg
    });
  }

  const { text, image } = extractInteractionOutputs(parsed);
  if (!image?.data) {
    return sendJson(res, 502, {
      error: text || 'Модель не вернула изображение. Попробуйте другую модель или уточните промпт.'
    });
  }

  return sendJson(res, 200, {
    mode: 'image',
    model,
    imageDataUrl: `data:${image.mimeType};base64,${image.data}`,
    mimeType: image.mimeType,
    text
  });
}

export default async function handler(req, res) {
  const session = requireAuth(req, res);
  if (!session) return;

  if (req.method === 'GET') {
    const hasEnvKey = Boolean((process.env.GEMINI_API_KEY || '').trim());
    return sendJson(res, 200, {
      configured: hasEnvKey,
      textModels: [
        { id: 'gemini-helium', label: 'Gemini Helium (Быстрый)' },
        { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite (Молниеносный)' },
        { id: 'gemini-4-neon', label: 'Gemini 4 Neon (Мощный)' }
      ],
      imageModels: [
        { id: 'gemini-nano-banana-2.1', label: 'Nano Banana 2.1' },
        { id: 'gemini-3.1-flash-lite-image', label: 'Nano Banana 2 Lite' },
        { id: 'gemini-nano-banana-3', label: 'Nano Banana 3 (Paid)' }
      ]
    });
  }

  if (req.method !== 'POST') {
    return sendJson(res, 405, { error: 'Method not allowed' });
  }

  const { key } = resolveApiKey(req);
  if (!key) {
    return sendJson(res, 503, {
      code: 'NO_API_KEY',
      error:
        'Ключ Google AI Studio ещё не добавлен. Добавьте GEMINI_API_KEY в Vercel → Settings → Environment Variables и сделайте Redeploy.'
    });
  }

  try {
    const body = await readJsonBody(req);
    if (body.mode === 'image') {
      return await handleImageGeneration(req, res, body, key);
    }
    return await handleStreamingChat(req, res, session, body, key);
  } catch (err) {
    console.error('/api/ai error:', err);
    if (!res.headersSent) {
      return sendJson(res, 500, { error: 'Ошибка соединения с Google AI Studio' });
    }
    writeSse(res, { type: 'error', error: 'Ошибка соединения с Google AI Studio' });
    res.end();
  }
}
