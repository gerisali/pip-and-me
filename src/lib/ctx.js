import { promptSummary } from './learner.js';

// The slice of the week pack + learner model the server needs to build Pip's prompt.
// Week focus for Super sentence cards; older packs fall back to her most frequent slips.
export function weekFocus(pack, learnerSummary) {
  if (pack?.focus?.errorTypes?.length) return { title: pack.focus.title, errorTypes: pack.focus.errorTypes };
  const types = (learnerSummary?.topErrors || []).map((e) => e.type).filter((t) => t !== 'other' && t !== 'spelling').slice(0, 2);
  return { title: types.join(', '), errorTypes: types.length ? types : ['be_missing'] };
}

export async function buildCtx(pack, settings, extra = {}) {
  const learner = await promptSummary();
  return {
    focus: weekFocus(pack, learner),
    level: pack?.level || 'starters',
    childName: settings.childName,
    characterName: settings.characterName || 'Pip',
    characterDescription: settings.characterDescription,
    pack: {
      title: pack?.title,
      theme: pack?.theme,
      chunks: (pack?.chunks || []).map((c) => ({ text: c.text })),
      vocab: (pack?.vocab || []).map((v) => ({ word: v.word })),
    },
    learner,
    ...extra,
  };
}
