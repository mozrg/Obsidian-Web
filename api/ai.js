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

export default async function handler(req, res) {
  const session = requireAuth(req, res);
  if (!session) return;

  if (req.method === 'GET') {
    const hasEnvKey = Boolean((process.env.GEMINI_API_KEY || '').trim());
    return sendJson(res, 200, {
      configured: hasEnvKey,
      textModel: 'gemini-helium',
      imageModels: [
        { id: 'gemini-nano-banana-2.1', label: 'Nano Banana 2.1 (Баланс)' },
        { id: 'gemini-3.1-flash-lite-image', label: 'Nano Banana 2 Lite (Быстро)' },
        { id: 'gemini-nano-banana-3', label: 'Nano Banana 3 (Макс. качество, Paid)' }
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
    const mode = body.mode === 'image' ? 'image' : 'chat';
    const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';

    if (!prompt) {
      return sendJson(res, 400, { error: 'Введите запрос или промпт' });
    }

    let payload;
    if (mode === 'image') {
      const model = ALLOWED_IMAGE_MODELS.has(body.model)
        ? body.model
        : 'gemini-nano-banana-2.1';
      const aspectRatio = ALLOWED_RATIOS.has(body.aspectRatio) ? body.aspectRatio : '1:1';

      payload = {
        model,
        input: prompt.slice(0, 4000),
        response_modalities: ['image'],
        response_format: {
          type: 'image',
          aspect_ratio: aspectRatio
        },
        store: false
      };
    } else {
      const model = ALLOWED_TEXT_MODELS.has(body.model) ? body.model : 'gemini-helium';
      const noteTitle = typeof body.noteTitle === 'string' ? body.noteTitle.slice(0, 140) : '';
      const noteContent =
        body.includeNoteContext && typeof body.noteContent === 'string'
          ? body.noteContent.slice(0, 14000)
          : '';

      const userInput = noteContent
        ? `Текущая заметка «${noteTitle}»:\n\n${noteContent}\n\n---\nЗапрос участника (${session.name}):\n${prompt}`
        : prompt;

      payload = {
        model,
        system_instruction:
          'Ты — геймдизайнер и технический ассистент проекта Spirebound (кооперативный 3D action-roguelike в Roblox в сеттинге мрачного средневекового фольклора и высокого фэнтези: Шпиль Треснувшего Колокола, Cult of the Lamb × Binding of Isaac). Отвечай по-русски, конкретно, структурированно, в чистом Obsidian Markdown (можно использовать списки, таблицы, [[вики-ссылки]] и блоки кода Luau). Без воды.',
        input: userInput,
        store: false
      };
    }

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

    if (mode === 'image') {
      if (!image?.data) {
        return sendJson(res, 502, {
          error: text || 'Модель не вернула изображение. Попробуйте другую модель или уточните промпт.'
        });
      }
      return sendJson(res, 200, {
        mode: 'image',
        model: payload.model,
        imageDataUrl: `data:${image.mimeType};base64,${image.data}`,
        mimeType: image.mimeType,
        text
      });
    }

    return sendJson(res, 200, {
      mode: 'chat',
      model: payload.model,
      text: text || 'Пустой ответ от модели.'
    });
  } catch (err) {
    console.error('/api/ai error:', err);
    return sendJson(res, 500, { error: 'Ошибка соединения с Google AI Studio' });
  }
}
