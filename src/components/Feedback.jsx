// v2 feedback: "see it, hear it, say it".
// - SuperCard: the corrected version of her own sentence, shown under her bubble (Emma does not say it).
// - FixIt: her own sentences as shuffled word tiles; she builds them, then says them.
// - SayCheck: a small mic that checks she said a sentence (generous: speech recognition is not perfect).
import { useMemo, useState } from 'react';
import { speak } from '../lib/audio.js';
import { events } from '../lib/db.js';
import { addStars } from '../lib/learner.js';
import Mic from './Mic.jsx';
import Icon from './Icon.jsx';

const words = (s) => String(s || '').toLowerCase().replace(/[’']/g, "'").replace(/[^a-z' ]+/g, ' ').split(/\s+/).filter(Boolean);
// Generous: 70% of the target words heard. Speech recognition and iPad dictation sometimes
// glue or split words ("goto" for "go to", "volley ball"), so those count too.
export function saidSentence(target, heard) {
  const t = words(target);
  const h = words(heard);
  if (!t.length) return false;
  const glued = h.join('');
  const seen = new Set(h);
  for (let i = 0; i + 1 < h.length; i++) seen.add(h[i] + h[i + 1]);
  let hit = 0;
  for (let i = 0; i < t.length; i++) {
    if (seen.has(t[i])) hit++;
    else if (i + 1 < t.length && seen.has(t[i] + t[i + 1])) { hit += 2; i++; }
    else if (t[i].length >= 4 && glued.includes(t[i])) hit++;
  }
  return hit / t.length >= 0.7;
}
const shuffle = (a) => {
  const out = a.map((x) => [Math.random(), x]).sort((p, q) => p[0] - q[0]).map((p) => p[1]);
  // never hand back the answer already in order
  return out.length > 1 && out.every((x, i) => x === a[i]) ? [...out.slice(1), out[0]] : out;
};

// Mic + verdict. onResult(true) when she said it, onResult(false) after two tries.
export function SayCheck({ target, onResult, label = 'Say it! · Söyle!' }) {
  const [tries, setTries] = useState(0);
  const [heard, setHeard] = useState('');
  return (
    <div className="say-check">
      <Mic
        small
        label={label}
        prompt={target}
        onText={(t) => {
          setHeard(t);
          if (saidSentence(target, t)) return onResult(true, t);
          if (tries >= 1) return onResult(false, t);
          setTries(tries + 1);
          speak('Almost! Listen and say it again.', { rate: 0.9 }).then(() => speak(target, { rate: 0.8 }));
        }}
      />
      {heard && <div className="tiny muted">I heard: “{heard}”</div>}
    </div>
  );
}

export function SuperCard({ sup, session }) {
  const [state, setState] = useState('new'); // new | say | ok | done
  if (!sup) return null;
  return (
    <div className={`super-card ${state}`}>
      <div className="super-head">
        <Icon name="sparkle" size={18} /> <b>Super sentence</b>
        {state === 'ok' && <span className="super-ok"><Icon name="star" size={16} className="star-icon" /> +1</span>}
      </div>
      <div className="super-text">{sup.better}</div>
      {sup.tip_tr && <div className="tiny muted">{sup.tip_tr}</div>}
      <div className="super-actions">
        <button className="btn small" onClick={() => speak(sup.better, { rate: 0.85 })} aria-label="Listen"><Icon name="speaker" size={18} /> Listen</button>
        {state === 'new' && (
          <button className="btn small primary" onClick={() => { setState('say'); speak(sup.better, { rate: 0.85 }); }}>
            <Icon name="mic" size={18} /> Say it
          </button>
        )}
      </div>
      {state === 'say' && (
        <SayCheck
          target={sup.better}
          onResult={async (ok, heard) => {
            setState(ok ? 'ok' : 'done');
            await events.add({ type: 'super_repeat', better: sup.better, heard, ok, session });
            if (ok) {
              await addStars(1);
              speak('Super sentence!');
            } else speak(`Good try! ${sup.better}`, { rate: 0.85 });
          }}
        />
      )}
    </div>
  );
}

// Build each sentence from shuffled tiles, then say it.
export function FixIt({ sentences, session, onFinish }) {
  const list = useMemo(() => sentences.filter(Boolean).slice(0, 3), [sentences]);
  const [i, setI] = useState(0);
  const [built, setBuilt] = useState([]);
  const [wrong, setWrong] = useState(0);
  const [phase, setPhase] = useState('build'); // build | say | done
  const target = list[i] || '';
  const answer = useMemo(() => target.replace(/[.!?]+$/, '').split(/\s+/).filter(Boolean), [target]);
  const tiles = useMemo(() => shuffle(answer.map((w, k) => ({ w, k }))), [answer]);

  if (!list.length) return null;
  if (i >= list.length) {
    return (
      <div className="card fixit">
        <h3><Icon name="check" size={20} /> Fix it! — done</h3>
        <p className="muted">Harika! Cümleleri sen kurdun.</p>
      </div>
    );
  }

  const next = () => {
    setBuilt([]);
    setWrong(0);
    setPhase('build');
    if (i + 1 >= list.length) onFinish?.();
    setI(i + 1);
  };

  async function check(b) {
    const ok = b.map((t) => t.w.toLowerCase()).join(' ') === answer.map((w) => w.toLowerCase()).join(' ');
    if (ok) {
      await events.add({ type: 'fixit', sentence: target, ok: true, tries: wrong + 1, session });
      await addStars(1);
      setPhase('say');
      speak(target, { rate: 0.85 });
    } else if (wrong >= 1) {
      await events.add({ type: 'fixit', sentence: target, ok: false, tries: wrong + 1, session });
      setBuilt(answer.map((w, k) => ({ w, k })));
      setPhase('say');
      speak(`Listen: ${target}`, { rate: 0.8 });
    } else {
      setWrong(wrong + 1);
      speak('Almost! Try again.');
      setTimeout(() => setBuilt([]), 700);
    }
  }

  return (
    <div className="card fixit">
      <h3><Icon name="pencil" size={20} /> Fix it! <span className="tiny muted">{i + 1}/{list.length} · Kelimeleri sıraya diz</span></h3>
      <div className="fixit-built">
        {built.length ? built.map((t, k) => (
          <button key={k} className="tile placed" disabled={phase !== 'build'} onClick={() => setBuilt(built.filter((_, j) => j !== k))}>{t.w}</button>
        )) : <span className="tiny muted">Kartlara dokun · Tap the words</span>}
        {phase !== 'build' && <span className="tile-dot">.</span>}
      </div>
      {phase === 'build' && (
        <div className="fixit-tiles">
          {tiles.map((t) => (
            <button key={t.k} className="tile" disabled={built.includes(t)} onClick={() => {
              const b = [...built, t];
              setBuilt(b);
              if (b.length === answer.length) check(b);
            }}>{t.w}</button>
          ))}
        </div>
      )}
      {phase === 'say' && (
        <>
          <div className="super-actions">
            <button className="btn small" onClick={() => speak(target, { rate: 0.85 })}><Icon name="speaker" size={18} /> Listen</button>
            <button className="btn small ghost" onClick={next}>Next ›</button>
          </div>
          <SayCheck target={target} onResult={async (ok) => {
            if (ok) speak('Yes! Super!');
            setTimeout(next, ok ? 900 : 300);
          }} />
        </>
      )}
    </div>
  );
}
