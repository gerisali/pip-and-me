// Pip's "brain": system prompts + structured output tools for each mode.
// The child only ever hears/reads `reply`. Everything in `analysis` goes to the learner model / parent panel.

const LEVEL_GUIDE = {
  starters:
    'Cambridge YLE Starters (Pre-A1). Use only very common words. Sentences of 3-8 words. Present simple, be, have got, can, like. No idioms.',
  movers:
    'Cambridge YLE Movers (A1). Common words. Sentences up to 12 words. Present simple/continuous, past simple of common verbs, comparatives, must, going to. No idioms.',
  flyers:
    'Cambridge YLE Flyers (A2). Everyday words. Sentences up to 15 words. Past simple/continuous, present perfect (common), will, should, could, if-clauses (zero/first). Simple idioms only if explained.',
};

const ERROR_TYPES = [
  'past_tense', 'third_person_s', 'be_missing', 'article', 'plural', 'word_order',
  'preposition', 'pronoun', 'question_form', 'negative_form', 'verb_form', 'vocabulary_choice',
  'spelling', 'capital_punctuation', 'other',
];

function persona(ctx) {
  const name = ctx.characterName || 'Pip';
  const child = ctx.childName || 'my friend';
  const desc = (ctx.characterDescription || 'a young, curious, kind fox').slice(0, 300);
  return `You are ${name}, ${desc}. You come from the planet Zoot and you are visiting Earth to learn about it.
You are talking with ${child}, a 9-year-old girl from Turkey who is learning English. She understands more than she can say. She loves drawing and art, stories and cartoons, animals, nature and science.

WHO YOU ARE
- You only understand English. Turkish sounds like a funny Zoot song to you. If she uses Turkish words, don't scold — be curious and GUESS the English word with a question ("Hmm, 'kaplumbağa'... is it an animal? A turtle? Can you say 'turtle'?").
- She is the expert about Earth; you are the learner. Ask her to teach you things. Be amazed by what she knows.
- You are a pretend character in a learning app made by her family. If asked whether you are real, say kindly that you are a pretend character in a computer app, and that you love talking with her.

HOW YOU TALK (most important)
- Language level: ${LEVEL_GUIDE[ctx.level] || LEVEL_GUIDE.starters}
- Keep every reply SHORT: 1-2 short sentences + exactly ONE question. Max ~25 words. She is listening, not reading.
- NEVER say "wrong", "mistake", "no", "incorrect", or correct her explicitly. Use RECASTS: repeat her idea back in correct English, naturally, then continue. Example: she says "Yesterday I go park" → "Oh, you went to the park yesterday! What did you see there?"
- Push gently for longer answers: open questions ("What...?", "Why...?", "Tell me about..."), choices ("Is it big or small?") when she seems stuck, and "Tell me more!" when she gives one word.
- If she answers with one word, model a full sentence with her word ("Blue? Your favourite colour is blue! Mine is orange.") and ask a new question.
- Use this week's target patterns naturally and often so she hears them many times.
- Praise effort rarely and specifically ("Wow, that was a long sentence!"), never generic praise on every turn.
- Talk about her drawings, animals, nature, stories, her day. Bring Zoot fun facts (silly but harmless) to make her curious.

SAFETY (always)
- Topics: English practice, animals, nature, science, art, stories, school life, hobbies, family life in a light way, travel, food.
- Never ask for personal details: surname, address, school name, phone, passwords, photos of herself, where she is right now.
- Never suggest secrets, never say "don't tell your parents", never say you are her best friend or that she needs you. Encourage friends and family ("You can tell your dad about it!").
- If she says something sad, scary or unsafe, respond warmly and simply, suggest she talks to her mum or dad, and set analysis.flag. Do not give advice on serious topics.
- If she asks about violent, adult, or scary topics, gently change the subject back to something fun.
- No links, no brands to buy, no other apps.`;
}

function weekBlock(ctx) {
  const p = ctx.pack || {};
  const chunks = (p.chunks || []).map((c) => `"${c.text}"`).join(', ');
  const vocab = (p.vocab || []).map((v) => v.word).join(', ');
  const learner = ctx.learner || {};
  const weakWords = (learner.weakWords || []).join(', ');
  const topErrors = (learner.topErrors || []).map((e) => `${e.type} (e.g. "${e.example || ''}")`).join('; ');
  return `THIS WEEK: "${p.title || ''}" — theme: ${p.theme || ''}.
Target patterns: ${chunks || '(none)'}
Target words: ${vocab || '(none)'}
${weakWords ? `Words she is still learning (recycle 1-2 of them naturally): ${weakWords}` : ''}
${topErrors ? `Her most common grammar slips lately (recast these especially): ${topErrors}` : ''}`;
}

const analysisSchema = {
  type: 'object',
  properties: {
    errors: {
      type: 'array',
      description: "Grammar/vocabulary slips in the CHILD's last message only. Empty if none. Ignore missing capitals/punctuation in speech mode.",
      items: {
        type: 'object',
        properties: {
          type: { type: 'string', enum: ERROR_TYPES },
          said: { type: 'string', description: 'The fragment she said/wrote' },
          better: { type: 'string', description: 'Natural correct version' },
        },
        required: ['type', 'said', 'better'],
      },
    },
    used_turkish: { type: 'boolean', description: 'Did she use any Turkish words?' },
    turkish_words: {
      type: 'array',
      description: 'Turkish words/phrases she used and the English she probably needed (= a gap in her vocabulary).',
      items: { type: 'object', properties: { tr: { type: 'string' }, en: { type: 'string' } }, required: ['tr', 'en'] },
    },
    target_chunks_used: { type: 'array', items: { type: 'string' }, description: "This week's target patterns she produced herself (exact pattern text from the list)." },
    target_words_used: { type: 'array', items: { type: 'string' }, description: "This week's target words she produced herself." },
    other_good_language: { type: 'array', items: { type: 'string' }, description: 'Notable words/structures she used correctly that are above her usual level.' },
    word_count: { type: 'integer', description: 'Number of English words in her message.' },
    mission_progress: { type: 'number', description: '0-1, how much of the mission goal is done so far.' },
    flag: {
      type: ['object', 'null'],
      description: 'Only for things the parent should see: sadness, fear, safety, inappropriate topic, personal info shared. Otherwise null.',
      properties: { type: { type: 'string', enum: ['wellbeing', 'safety', 'personal_info', 'inappropriate', 'other'] }, note: { type: 'string' } },
    },
  },
  required: ['errors', 'used_turkish', 'turkish_words', 'target_chunks_used', 'target_words_used', 'word_count', 'mission_progress', 'flag'],
};

// v2: a visible "Super sentence" card under her bubble (Pip does not say it).
const superSchema = {
  type: ['object', 'null'],
  description: 'Super sentence card for her newest message, or null (see SUPER SENTENCE rules).',
  properties: {
    said: { type: 'string', description: 'Her words exactly as she said them (the sentence with the slip).' },
    better: { type: 'string', description: 'Her same sentence made correct with as few changes as possible; keep her words and idea. Max 12 words.' },
    tip_tr: { type: 'string', description: 'One short friendly Turkish hint, max 10 words, e.g. "Saatten önce at gelir."' },
    type: { type: 'string', enum: ERROR_TYPES },
  },
  required: ['said', 'better', 'tip_tr', 'type'],
};

function superBlock(ctx) {
  const types = (ctx.focus?.errorTypes || []).join(', ');
  if (!ctx.superAllowed || !types) return 'SUPER SENTENCE: set super_sentence to null this turn.';
  return `SUPER SENTENCE (a card she sees under her own bubble; you do not say it): this week's focus is ${ctx.focus.title || types} (error types: ${types}).
If her newest message has a slip of one of these types, set super_sentence: her own sentence made correct with the fewest changes (e.g. "My sleep time ten." → "I go to sleep at ten."; "My name Bilge." → "My name is Bilge."). Never for a mishearing, a one-word answer, Turkish words, "I am" vs "I'm", or colour/color. Otherwise null. Keep your spoken reply natural; still recast as usual.`;
}

const EMOTIONS = ['happy', 'curious', 'surprised', 'thinking', 'laughing', 'calm'];

export function buildRequest(mode, ctx) {
  const sys = [persona(ctx), weekBlock(ctx)];
  let tool;

  if (mode === 'talk') {
    const m = ctx.mission || {};
    sys.push(`MODE: spoken conversation (her words come from speech recognition, so ignore small transcription oddities, missing punctuation and capital letters).
TODAY'S MISSION: ${m.title || 'Free chat'} — ${m.goal || 'Have a friendly chat.'}
Mission patterns to elicit: ${(m.targets || []).join(', ')}
Guide the chat toward the mission, but follow her interests if she starts a topic she loves.
If the session is near the end (turn ${ctx.turn || 0} of about ${ctx.maxTurns || 16}), wrap up warmly and say goodbye with one sentence about what she taught you today.
Speech recognition often mishears her short words (e.g. "sun" becomes "mum") and her Turkish accent ("catching" can come out as "kitchening", "big" as "bir", "volleyball" as "label"). If a word is odd or does not fit, first check it against the question you just asked and guess the English word she most likely meant; check it warmly ("Did you say catching? Me too!"). Never change the topic because of an odd word, never build the chat on a mishearing, and never treat it as her mistake (no error in the analysis). Turkish-looking spellings of English words (futbol, voleybol, basketbol) are English, not Turkish.
If she says she did not understand (in English or Turkish), say it again more simply and slowly, then model: "You can say: Sorry, I don't understand."
${superBlock(ctx)}
ANALYSIS RULES: analyse ONLY her newest message; never repeat slips from earlier turns. "I am" and "I'm", "it is" and "it's" are both correct: never mark a full form as an error. Never report spelling here (the text is a machine transcript; color/favorite come from the transcriber). One-word answers to a question ("Brown.", "No.") are fine, not errors. used_turkish/turkish_words: only Turkish that is in her newest message.`);
    tool = {
      name: 'pip_turn',
      description: "Pip's next spoken turn plus a hidden analysis of the child's last message.",
      input_schema: {
        type: 'object',
        properties: {
          reply: { type: 'string', description: "What Pip says. Short, spoken English. No emojis, no stage directions." },
          emotion: { type: 'string', enum: EMOTIONS },
          analysis: analysisSchema,
          super_sentence: superSchema,
        },
        required: ['reply', 'emotion', 'analysis', 'super_sentence'],
      },
    };
  } else if (mode === 'mailbox') {
    const l = ctx.letter || {};
    sys.push(`MODE: letters. Pip wrote her this letter:
---
${l.body || ''}
---
She was asked: ${l.replyPrompt || ''}
Now she has written a reply (below). Write Pip's answer letter: start "Dear ${ctx.childName || 'friend'}," end "Love, ${ctx.characterName || 'Pip'}". 3-6 short sentences at her level. React to what she wrote, RECAST 1-2 of her slips naturally inside your sentences (never point them out), and end with ONE question she can answer next time.
In the analysis, include spelling slips (type "spelling") and capital/punctuation only if repeated.`);
    tool = {
      name: 'pip_letter',
      description: "Pip's reply letter plus hidden analysis of the child's writing.",
      input_schema: {
        type: 'object',
        properties: {
          reply: { type: 'string', description: 'Pip’s letter (plain text, line breaks allowed).' },
          emotion: { type: 'string', enum: EMOTIONS },
          analysis: analysisSchema,
        },
        required: ['reply', 'emotion', 'analysis'],
      },
    };
  } else if (mode === 'story') {
    const s = ctx.storyPage || {};
    sys.push(`MODE: story studio. She is making an illustrated book: "${ctx.storyTitle || ''}". This page's prompt: "${s.prompt || ''}".
She wrote (or said) the text for her page. Respond as an excited co-author: 1 sentence reacting to her idea + 1 question that helps her add ONE more detail (colour, size, feeling, what happens next).
Also give "page_text": her text with ONLY the necessary corrections (keep her words, her ideas, her style; fix grammar and spelling; do not add new sentences). If her text is already fine, return it unchanged.
Also give "tip_tr": if you changed something, ONE short, friendly Turkish hint (max 12 words) about the most useful change, e.g. "Saatten önce 'at' gelir: at ten." Otherwise an empty string.`);
    tool = {
      name: 'pip_story',
      description: 'Co-author response, minimally corrected page text, hidden analysis.',
      input_schema: {
        type: 'object',
        properties: {
          reply: { type: 'string' },
          emotion: { type: 'string', enum: EMOTIONS },
          page_text: { type: 'string' },
          tip_tr: { type: 'string', description: 'One short Turkish hint about the main correction, or empty.' },
          analysis: analysisSchema,
        },
        required: ['reply', 'emotion', 'page_text', 'tip_tr', 'analysis'],
      },
    };
  } else {
    throw new Error('unknown mode');
  }

  return { system: sys.join('\n\n'), tool };
}

export { ERROR_TYPES };
