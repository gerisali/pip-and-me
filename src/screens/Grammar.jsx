// v2 phase 2: "Emma's Oopsies" — the week's grammar focus in ~4 minutes.
//   1. Rule card: one Turkish sentence + wrong → right examples (tap to hear the right one).
//   2. Practice from pack.focus.practice: choose (fill the gap), fix (which one is right?), build (word tiles).
//   3. Emma's oopsies (pack.focus.oopsies): Emma makes the mistake, Bilge is the teacher and fixes it.
// Mistakes are free: a wrong tap shows the answer, never a red screen.
import { useEffect, useMemo, useState } from 'react';
import { useApp } from '../App.jsx';
import { TopBar } from './Home.jsx';
import Pip from '../character/Pip.jsx';
import Icon from '../components/Icon.jsx';
import { FixIt, SayCheck } from '../components/Feedback.jsx';
import { speak, prefetch } from '../lib/audio.js';
import { events } from '../lib/db.js';
import { addStars } from '../lib/learner.js';
import { markPlanItem } from '../lib/content.js';
import { useSession } from '../lib/session.js';

const shuffle = (a) => a.map((x) => [Math.random(), x]).sort((p, q) => p[0] - q[0]).map((p) => p[1]);
const PRAISE = ['Yes!', 'Super!', 'Great job!', 'You got it!', 'Brilliant!'];
const praise = () => PRAISE[Math.floor(Math.random() * PRAISE.length)];

// Build the card list for this week (max 4 practice + 2 oopsies keeps it ~4 minutes).
export function grammarCards(focus) {
  if (!focus) return [];
  const practice = shuffle(focus.practice || []).slice(0, 4).map((p) => ({ kind: p.type, ...p }));
  const oops = shuffle(focus.oopsies || []).slice(0, 2).map((o) => ({ kind: 'oopsie', ...o }));
  return [{ kind: 'rule' }, ...practice, ...oops];
}

export default function Grammar() {
  const { pack, go, settings, customImage } = useApp();
  const focus = pack?.focus;
  const session = useSession('grammar', { week: pack?.id });
  const cards = useMemo(() => grammarCards(focus), [focus]);
  const [i, setI] = useState(0);
  const [score, setScore] = useState(0);
  const [finished, setFinished] = useState(false);
  const name = settings.characterName || 'Emma';

  useEffect(() => {
    prefetch([
      ...(focus?.examples || []).map((e) => e.right),
      ...(focus?.oopsies || []).flatMap((o) => [o.right, `Oops! I said: ${o.wrong}`]),
    ]);
  }, [focus]); // eslint-disable-line react-hooks/exhaustive-deps

  async function next(ok) {
    if (ok) setScore((s) => s + 1);
    if (i + 1 >= cards.length) {
      setFinished(true);
      await addStars(2);
      await markPlanItem('grammar');
      speak(`Thank you, teacher ${settings.childName}! You fixed my mistakes!`);
    } else setI(i + 1);
  }

  async function log(card, ok, extra = {}) {
    await events.add({ type: 'grammar_item', kind: card.kind, ok, week: pack?.id, session, sentence: card.right || card.q || '', ...extra });
  }

  if (!focus) {
    return (
      <div className="screen center-col">
        <TopBar title="Oopsies" onBack={() => go('home')} module="grammar" />
        <p className="muted center-text">Bu haftanın paketinde gramer kartı yok. Yeni haftalarda burada olacak.</p>
        <button className="btn primary" onClick={() => go('home')}>Back home</button>
      </div>
    );
  }

  if (finished) {
    return (
      <div className="screen center-col">
        <Pip state="happy" size={160} customImage={customImage} />
        <h2>Teacher {settings.childName}! <Icon name="star" size={26} className="star-icon" /></h2>
        <p>You helped {name} {score} times.</p>
        <p className="muted">{name}'in hatalarını sen düzelttin. Hata yapmak öğrenmenin parçası!</p>
        <button className="btn primary big" onClick={() => go('home')}>Back home</button>
      </div>
    );
  }

  const card = cards[i];
  return (
    <div className="screen grammar">
      <TopBar title={`${name}'s Oopsies`} onBack={() => go('home')} module="grammar" right={<span className="tiny muted">{i + 1}/{cards.length}</span>} />
      <div className="grammar-stage">
        <Pip state={card.kind === 'oopsie' ? 'surprised' : 'happy'} size={110} customImage={customImage} />
      </div>
      {card.kind === 'rule' && <RuleCard focus={focus} onNext={() => next(false)} />}
      {card.kind === 'choose' && <ChooseCard key={i} card={card} onDone={async (ok) => { await log(card, ok); next(ok); }} />}
      {card.kind === 'fix' && <PickRightCard key={i} card={card} onDone={async (ok) => { await log(card, ok); next(ok); }} />}
      {card.kind === 'build' && (
        <FixIt key={i} sentences={[card.right]} session={session} onFinish={() => next(true)} />
      )}
      {card.kind === 'oopsie' && <OopsieCard key={i} card={card} name={name} session={session} onDone={async (ok) => { await log(card, ok); next(ok); }} />}
    </div>
  );
}

function RuleCard({ focus, onNext }) {
  return (
    <div className="card grammar-card">
      <h3><Icon name="bulb" size={20} /> {focus.title}</h3>
      <p>{focus.ruleTr}</p>
      <div className="rule-examples">
        {(focus.examples || []).map((e, k) => (
          <button key={k} className="rule-example" onClick={() => speak(e.right, { rate: 0.85 })}>
            {e.tr && <span className="tiny muted">{e.tr}</span>}
            <span className="wrong-line">{e.wrong}</span>
            <span className="right-line"><Icon name="speaker" size={16} /> {e.right}</span>
          </button>
        ))}
      </div>
      <button className="btn primary" onClick={onNext}>Got it! · Anladım ›</button>
    </div>
  );
}

// "My class starts ___ twelve." + [at, on, in]
function ChooseCard({ card, onDone }) {
  const [picked, setPicked] = useState(null);
  const answer = card.options[card.answer];
  const full = card.q.replace('___', answer);
  async function pick(k) {
    if (picked !== null) return;
    setPicked(k);
    const ok = k === card.answer;
    await speak(ok ? praise() : 'Good try! Listen.');
    await speak(full, { rate: 0.85 });
  }
  return (
    <div className="card grammar-card">
      <h3>Choose · Doğru kelimeyi seç</h3>
      <p className="big-sentence">
        {card.q.split('___').map((part, k, arr) => (
          <span key={k}>{part}{k < arr.length - 1 && <span className={`gap ${picked !== null ? 'filled' : ''}`}>{picked !== null ? answer : '___'}</span>}</span>
        ))}
      </p>
      <div className="tiles">
        {card.options.map((o, k) => (
          <button key={k} className={`tile ${picked !== null && k === card.answer ? 'right' : ''} ${picked === k && k !== card.answer ? 'missed' : ''}`} onClick={() => pick(k)}>{o}</button>
        ))}
      </div>
      {picked !== null && <button className="btn primary" onClick={() => onDone(picked === card.answer)}>Next ›</button>}
    </div>
  );
}

// wrong vs right, shuffled: "Which one is right?" then say it.
function PickRightCard({ card, onDone }) {
  const options = useMemo(() => shuffle([card.wrong, card.right]), [card]);
  const [picked, setPicked] = useState(null);
  const [said, setSaid] = useState(false);
  async function pick(o) {
    if (picked) return;
    setPicked(o);
    await speak(o === card.right ? praise() : 'Good try! This one is right.');
    await speak(card.right, { rate: 0.85 });
  }
  return (
    <div className="card grammar-card">
      <h3>Which one is right? · Hangisi doğru?</h3>
      <div className="pick-list">
        {options.map((o) => (
          <button key={o} className={`pick ${picked && o === card.right ? 'right' : ''} ${picked === o && o !== card.right ? 'missed' : ''}`} onClick={() => pick(o)}>{o}</button>
        ))}
      </div>
      {picked && !said && <SayCheck target={card.right} onResult={(ok) => { if (ok) speak('Super!'); setSaid(true); }} />}
      {picked && <button className="btn primary" onClick={() => onDone(picked === card.right)}>Next ›</button>}
    </div>
  );
}

// Emma says the wrong sentence; Bilge (the teacher) rebuilds it.
function OopsieCard({ card, name, session, onDone }) {
  const [step, setStep] = useState('listen'); // listen | fix
  useEffect(() => {
    speak(`Oops! I said: ${card.wrong}`);
  }, [card.wrong]);
  return (
    <div className="card grammar-card oopsie">
      <h3><Icon name="sparkle" size={20} /> {name}'s oopsie! · {name} hata yaptı!</h3>
      <p className="big-sentence oops-line">“{card.wrong}”</p>
      {step === 'listen' ? (
        <>
          <p className="muted">Can you help {name}? Doğrusunu sen kur!</p>
          <div className="super-actions">
            <button className="btn small" onClick={() => speak(`Oops! I said: ${card.wrong}`)}><Icon name="replay" size={18} /> Again</button>
            <button className="btn primary" onClick={() => setStep('fix')}>I can fix it! ›</button>
          </div>
        </>
      ) : (
        <FixIt sentences={[card.right]} session={session} onFinish={() => onDone(true)} />
      )}
    </div>
  );
}
