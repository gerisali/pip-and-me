// All provider/model choices live here and can be changed with environment variables
// (Vercel → Project → Settings → Environment Variables, or a local .env file).

const env = (k, d) => (process.env[k] && process.env[k].trim()) || d;

export const config = {
  anthropicKey: env('ANTHROPIC_API_KEY', ''),
  openaiKey: env('OPENAI_API_KEY', ''),
  passcode: env('APP_PASSCODE', ''),

  // Pip's brain. Fast + cheap model for live conversation.
  chatModel: env('CHAT_MODEL', 'claude-haiku-5-5'),
  chatEffort: env('CHAT_EFFORT', 'low'),

  // Speech-to-text.
  sttModel: env('STT_MODEL', 'gpt-transcribe'),
  // Languages the transcriber may write. English only: with 'en,tr' her accented English was
  // written in Turkish spelling ("futbol", "Bir tree", "kitchening"). Turkish words she uses still
  // come through in Latin letters and Claude spots them.
  sttLanguages: env('STT_LANGUAGES', 'en').split(',').map((x) => x.trim()).filter(Boolean),

  // Text-to-speech. 'openai' | 'browser'.
  // The Speech API models (gpt-4o-mini-tts, tts-1) shut down 2027-01-06; gpt-realtime-2.1-mini
  // runs over the Realtime API (server/realtimeTts.js). The old model is only a backup until then.
  ttsProvider: env('TTS_PROVIDER', 'openai'),
  ttsModel: env('TTS_MODEL', 'gpt-realtime-2.1-mini'),
  ttsFallbackModel: env('TTS_FALLBACK_MODEL', 'gpt-4o-mini-tts'),
  ttsVoice: env('TTS_VOICE', 'marin'),
  ttsInstructions: env(
    'TTS_INSTRUCTIONS',
    'a friendly, curious young fox talking to a 9-year-old English learner; warm, clear, a little slower than normal, gently enthusiastic.'
  ),

  moderation: env('MODERATION', 'on') !== 'off',
};

export const isMock = () => !config.anthropicKey;
