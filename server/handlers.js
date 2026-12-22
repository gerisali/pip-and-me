// Web-standard (Request → Response) handlers, shared by Vercel functions (api/*.js)
// and the local Vite dev server (vite.config.js).
import { config, isMock } from './config.js';
import { buildRequest } from './prompts.js';
import { mockChat } from './mock.js';
import { cloudEnabled, redis, pipeline, K } from './store.js';
import { cleanAnalysis, cleanSuper } from '../src/lib/cleanAnalysis.js';
import { realtimeTts, realtimeVoice } from './realtimeTts.js';

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });

function authorized(req) {
  if (!config.passcode) return true;
  return req.headers.get('x-app-code') === config.passcode;
}

// ---------- moderation ----------
async function moderate(text) {
  if (!config.moderation || !config.openaiKey || !text) return { flagged: false };
  try {
    const r = await fetch('https://api.openai.com/v1/moderations', {
      method: 'POST',
      headers: { authorization: `Bearer ${config.openaiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'omni-moderation-latest', input: text }),
    });
    if (!r.ok) return { flagged: false };
    const d = await r.json();
    const res = d.results?.[0];
    if (!res?.flagged) return { flagged: false };
    const cats = Object.entries(res.categories || {}).filter(([, v]) => v).map(([k]) => k);
    return { flagged: true, categories: cats };
  } catch {
    return { flagged: false };
  }
}

const SAFE_REDIRECT = {
  reply: "Hmm, let's talk about something else. Can you tell me about your favourite animal?",
  emotion: 'calm',
};

// page_text is her page with small fixes. If the model wrote something else (its own reply, new sentences), keep her text.
function cleanPageText(pageText, childText) {
  const words = (s) => String(s || '').toLowerCase().match(/[a-zçğıöşü']+/g) || [];
  const mine = words(childText);
  const theirs = words(pageText);
  if (!pageText || !mine.length) return childText || pageText || '';
  const set = new Set(mine);
  const kept = theirs.filter((w) => set.has(w)).length / theirs.length;
  if (theirs.length > mine.length * 1.6 + 4 || kept < 0.5) return childText;
  return pageText;
}

// ---------- /api/health ----------
export async function health(req) {
  if (!authorized(req)) return json({ error: 'unauthorized' }, 401);
  return json({
    ok: true,
    mock: isMock(),
    stt: !!config.openaiKey,
    tts: config.ttsProvider === 'openai' && !!config.openaiKey ? 'openai' : 'browser',
    ttsModel: config.ttsModel,
    chatModel: config.chatModel,
    cloud: cloudEnabled(),
  });
}

// ---------- /api/chat ----------
// body: { mode, ctx: {...}, messages: [{role:'pip'|'child', text}] }
export async function chat(req) {
  if (!authorized(req)) return json({ error: 'unauthorized' }, 401);
  let body;
  try {
    body = await req.json();
  } catch {
    return json({ error: 'bad json' }, 400);
  }
  const { mode = 'talk', ctx = {}, messages = [] } = body;
  const lastChild = [...messages].reverse().find((m) => m.role === 'child')?.text || '';

  const mod = await moderate(lastChild);
  if (mod.flagged) {
    return json({
      ...SAFE_REDIRECT,
      page_text: undefined,
      analysis: {
        errors: [], used_turkish: false, turkish_words: [], target_chunks_used: [], target_words_used: [],
        word_count: lastChild.split(/\s+/).filter(Boolean).length, mission_progress: 0,
        flag: { type: 'inappropriate', note: `Moderation: ${mod.categories.join(', ')}` },
      },
      moderated: true,
    });
  }

  if (isMock()) return json(mockChat(mode, ctx, messages));

  let system, tool;
  try {
    ({ system, tool } = buildRequest(mode, ctx));
  } catch (e) {
    return json({ error: e.message }, 400);
  }

  // Map conversation to Claude messages. Pip = assistant, child = user. Must start with user.
  const conv = [];
  for (const m of messages.slice(-24)) {
    const role = m.role === 'pip' ? 'assistant' : 'user';
    const text = (m.text || '').trim() || '(silence)';
    if (conv.length && conv.at(-1).role === role) conv.at(-1).content += `\n${text}`;
    else conv.push({ role, content: text });
  }
  if (!conv.length || conv[0].role !== 'user') conv.unshift({ role: 'user', content: '(The child opens the app.)' });
  if (conv.at(-1).role !== 'user') conv.push({ role: 'user', content: '(The child is quiet. Encourage her gently with an easy question.)' });

  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'x-api-key': config.anthropicKey,
      'anthropic-version': '2023-06-01',
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      model: config.chatModel,
      max_tokens: 1200,
      system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
      messages: conv,
      tools: [tool],
      tool_choice: { type: 'tool', name: tool.name },
      thinking: { type: 'disabled' },
      output_config: { effort: config.chatEffort },
    }),
  });
  if (!r.ok) {
    const t = await r.text();
    return json({ error: 'model_error', status: r.status, detail: t.slice(0, 500) }, 502);
  }
  const d = await r.json();
  const out = d.content?.find((c) => c.type === 'tool_use')?.input;
  if (!out?.reply) return json({ error: 'no_output' }, 502);

  // Moderate Pip's own output as well (belt and braces).
  const outMod = await moderate(out.reply);
  if (outMod.flagged) return json({ ...SAFE_REDIRECT, analysis: out.analysis, moderated: true });

  out.analysis = cleanAnalysis(out.analysis, lastChild, mode);
  if (mode === 'story') out.page_text = cleanPageText(out.page_text, lastChild);
  if (mode === 'talk') out.super_sentence = ctx.superAllowed ? cleanSuper(out.super_sentence, lastChild) : null;
  return json({ ...out, usage: d.usage });
}

// ---------- /api/transcribe ----------
// multipart: file=<audio>, prompt=<optional context>
export async function transcribe(req) {
  if (!authorized(req)) return json({ error: 'unauthorized' }, 401);
  if (!config.openaiKey) return json({ error: 'stt_unavailable' }, 501);
  const form = await req.formData();
  const file = form.get('file');
  if (!file) return json({ error: 'no file' }, 400);
  const fd = new FormData();
  const name = file.name || (file.type?.includes('mp4') ? 'speech.mp4' : 'speech.webm');
  fd.append('file', file, name);
  fd.append('model', config.sttModel);
  const prompt = form.get('prompt');
  if (config.sttModel === 'gpt-transcribe') {
    for (const l of config.sttLanguages) fd.append('languages[]', l);
  } else {
    fd.append('language', config.sttLanguages[0] || 'en');
  }
  const hint = 'A 9-year-old Turkish girl speaking English with a Turkish accent. Write English words in normal English spelling (go to, volleyball, football, big, catching).';
  fd.append('prompt', `${hint} ${prompt ? String(prompt) : ''}`.slice(0, 800));
  const r = await fetch('https://api.openai.com/v1/audio/transcriptions', {
    method: 'POST',
    headers: { authorization: `Bearer ${config.openaiKey}` },
    body: fd,
  });
  if (!r.ok) return json({ error: 'stt_error', status: r.status, detail: (await r.text()).slice(0, 500) }, 502);
  const d = await r.json();
  return json({ text: d.text || '', languages: d.languages || null });
}

// ---------- /api/tts ----------
// body: { text, voice?, persona? } → audio (wav from Realtime, mp3 from the old Speech API)
// Realtime first; until the old Speech API shuts down (2027-01-06) it stays as a backup.
// If both fail the client falls back to the device voice. x-tts-engine says which one answered.
const SPEECH_API_END = Date.parse('2027-01-06T00:00:00Z');

export async function tts(req) {
  if (!authorized(req)) return json({ error: 'unauthorized' }, 401);
  if (config.ttsProvider !== 'openai' || !config.openaiKey) return json({ error: 'use_browser_tts' }, 501);
  const { text, voice, persona } = await req.json();
  if (!text) return json({ error: 'no text' }, 400);
  const input = String(text).slice(0, 1500);
  const style = persona
    ? `you are ${String(persona).slice(0, 200)}, talking to a 9-year-old English learner; warm, clear, a little slower than normal, gently enthusiastic.`
    : config.ttsInstructions;
  const errors = [];

  if (config.ttsModel.startsWith('gpt-realtime')) {
    try {
      const audio = await realtimeTts({
        apiKey: config.openaiKey,
        model: config.ttsModel,
        text: input,
        voice: realtimeVoice(voice, realtimeVoice(config.ttsVoice)),
        style,
      });
      return new Response(audio, {
        status: 200,
        headers: { 'content-type': 'audio/wav', 'cache-control': 'private, max-age=86400', 'x-tts-engine': config.ttsModel },
      });
    } catch (e) {
      errors.push(String(e?.message || e));
    }
  }

  const speechModel = config.ttsModel.startsWith('gpt-realtime') ? config.ttsFallbackModel : config.ttsModel;
  if (speechModel && Date.now() < SPEECH_API_END) {
    const VOICES = ['alloy', 'ash', 'ballad', 'coral', 'echo', 'fable', 'nova', 'onyx', 'sage', 'shimmer', 'verse', 'marin', 'cedar'];
    const r = await fetch('https://api.openai.com/v1/audio/speech', {
      method: 'POST',
      headers: { authorization: `Bearer ${config.openaiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        model: speechModel,
        voice: VOICES.includes(voice) ? voice : config.ttsVoice,
        input,
        instructions: style,
        response_format: 'mp3',
      }),
    });
    if (r.ok) {
      return new Response(r.body, {
        status: 200,
        headers: { 'content-type': 'audio/mpeg', 'cache-control': 'private, max-age=86400', 'x-tts-engine': speechModel },
      });
    }
    errors.push(`speech ${r.status}: ${(await r.text()).slice(0, 200)}`);
  }
  console.error('tts failed', errors);
  return json({ error: 'tts_error', detail: errors.join(' | ').slice(0, 500) }, 502);
}

// ---------- /api/sync ----------
// One endpoint, several operations (any combination in one body):
//   events: [...]        child pushes new learning events (idempotent: keyed by event id)
//   put: {key, v, t}     store a synced value if t is newer than the cloud's copy (last write wins)
//   get: key             fetch a synced value
//   pullEvents: true     return every event (parent devices)
//   reset: 'progress' | 'all'
// Always returns meta: { key: t } and the last reset marker.
const SYNC_KEYS = ['settings', 'learner', 'letters', 'missionsDone', 'planState', 'planIndex', 'currentWeek', 'importedPacks', 'characterImages'];
const PROGRESS_KEYS = ['learner', 'letters', 'missionsDone', 'planState', 'planIndex', 'currentWeek'];

export async function sync(req) {
  if (!authorized(req)) return json({ error: 'unauthorized' }, 401);
  if (!cloudEnabled()) return json({ error: 'cloud_disabled' }, 501);
  const b = await req.json().catch(() => ({}));
  const out = {};

  if (b.reset === 'progress' || b.reset === 'all') {
    const keys = b.reset === 'all' ? SYNC_KEYS : PROGRESS_KEYS;
    const marker = { t: Date.now(), scope: b.reset };
    await pipeline([
      ['DEL', K.events, ...keys.map(K.value)],
      ['HDEL', K.times, ...keys],
      ['SET', K.reset, JSON.stringify(marker)],
    ]);
    out.resetDone = marker;
  }

  if (Array.isArray(b.events) && b.events.length) {
    const args = ['HSET', K.events];
    for (const e of b.events.slice(0, 200)) if (e && e.id != null) args.push(String(e.id), JSON.stringify(e));
    if (args.length > 2) await redis(...args);
    out.stored = (args.length - 2) / 2;
  }

  if (b.put && SYNC_KEYS.includes(b.put.key)) {
    const { key, v, t } = b.put;
    const cur = Number((await redis('HGET', K.times, key)) || 0);
    if (Number(t) > cur) {
      await pipeline([
        ['SET', K.value(key), JSON.stringify(v ?? null)],
        ['HSET', K.times, key, Number(t)],
      ]);
      out.put = 'ok';
    } else out.put = 'stale';
  }

  if (b.get && SYNC_KEYS.includes(b.get)) {
    const [v, t] = await pipeline([
      ['GET', K.value(b.get)],
      ['HGET', K.times, b.get],
    ]);
    out.value = v == null ? null : JSON.parse(v);
    out.t = Number(t || 0);
  }

  if (b.pullEvents) {
    const vals = (await redis('HVALS', K.events)) || [];
    out.events = vals.map((x) => JSON.parse(x)).sort((a, z) => (a.ts || 0) - (z.ts || 0));
  }

  const [flat, reset] = await pipeline([['HGETALL', K.times], ['GET', K.reset]]);
  const meta = {};
  for (let i = 0; i + 1 < (flat || []).length; i += 2) meta[flat[i]] = Number(flat[i + 1]);
  out.meta = meta;
  out.reset = reset ? JSON.parse(reset) : null;
  out.now = Date.now();
  return json(out);
}

export const routes = { health, chat, transcribe, tts, sync };
