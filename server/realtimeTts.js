// Text-to-speech through OpenAI's Realtime API (gpt-realtime-2.1-mini).
// /v1/audio/speech and its models (tts-1, gpt-4o-mini-tts) shut down on 2027-01-06;
// the replacement only runs over a live session, so we open a short WebSocket per clip,
// ask for an out-of-band audio response that reads the text verbatim, and wrap the
// 24 kHz PCM16 we get back as a WAV file.
import WebSocket from 'ws';

export const REALTIME_VOICES = ['alloy', 'ash', 'ballad', 'coral', 'echo', 'sage', 'shimmer', 'verse', 'marin', 'cedar'];
// voices the old Speech API had but Realtime does not
const VOICE_MAP = { fable: 'ballad', nova: 'shimmer', onyx: 'ash' };
export const realtimeVoice = (v, fallback = 'marin') => (REALTIME_VOICES.includes(v) ? v : VOICE_MAP[v] || fallback);

const RATE = 24000;

export function readAloudInstructions(style) {
  return [
    'You are a text-to-speech voice, not a chat partner.',
    'Read the text in the user message aloud EXACTLY as written, word for word: add nothing, leave nothing out, do not answer it, greet, explain or comment.',
    'If it is a single word, a letter or a sound (like "sh" or "igh"), say only that.',
    'The text is English for a 9-year-old learner. Pronounce every word clearly with natural, standard English pronunciation.',
    style ? `Voice style: ${style}` : '',
  ].filter(Boolean).join(' ');
}

export function realtimeTts({ apiKey, model, text, voice, style, timeoutMs = 25000, baseUrl = 'wss://api.openai.com/v1/realtime' }) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${baseUrl}?model=${encodeURIComponent(model)}`, {
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    const chunks = [];
    let settled = false;
    const done = (err, val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { ws.close(); } catch { /* already closed */ }
      err ? reject(err) : resolve(val);
    };
    const timer = setTimeout(() => done(new Error('realtime_tts_timeout')), timeoutMs);
    const send = (o) => ws.send(JSON.stringify(o));

    ws.on('open', () => {
      send({
        type: 'session.update',
        session: {
          type: 'realtime',
          output_modalities: ['audio'],
          instructions: readAloudInstructions(style),
          audio: {
            input: { turn_detection: null },
            output: { format: { type: 'audio/pcm', rate: RATE }, voice },
          },
        },
      });
    });

    ws.on('message', (raw) => {
      let ev;
      try { ev = JSON.parse(raw.toString()); } catch { return; }
      switch (ev.type) {
        case 'session.updated':
          send({
            type: 'response.create',
            response: {
              conversation: 'none',
              output_modalities: ['audio'],
              input: [{ type: 'message', role: 'user', content: [{ type: 'input_text', text }] }],
            },
          });
          break;
        case 'response.output_audio.delta':
          if (ev.delta) chunks.push(Buffer.from(ev.delta, 'base64'));
          break;
        case 'response.done': {
          const status = ev.response?.status;
          if (status && status !== 'completed') return done(new Error(`realtime_tts_${status}`));
          const pcm = Buffer.concat(chunks);
          if (!pcm.length) return done(new Error('realtime_tts_empty'));
          return done(null, wav(pcm));
        }
        case 'error':
          return done(new Error(`realtime_tts_error: ${ev.error?.message || 'unknown'}`));
        default:
      }
    });
    ws.on('error', (e) => done(e));
    ws.on('close', () => done(new Error('realtime_tts_closed')));
  });
}

// PCM16 mono → WAV
export function wav(pcm, rate = RATE) {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0);
  h.writeUInt32LE(36 + pcm.length, 4);
  h.write('WAVE', 8);
  h.write('fmt ', 12);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20); // PCM
  h.writeUInt16LE(1, 22); // mono
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write('data', 36);
  h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}
