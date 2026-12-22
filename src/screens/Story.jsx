import { useEffect, useMemo, useState } from 'react';
import { useApp } from '../App.jsx';
import Icon from '../components/Icon.jsx';
import { TopBar } from './Home.jsx';
import Pip from '../character/Pip.jsx';
import Mic from '../components/Mic.jsx';
import Readable from '../components/Readable.jsx';
import { speak } from '../lib/audio.js';
import { chat } from '../lib/api.js';
import { events, kv } from '../lib/db.js';
import { applyAnalysis, addStars } from '../lib/learner.js';
import { markPlanItem } from '../lib/content.js';
import { buildCtx } from '../lib/ctx.js';
import { useSession } from '../lib/session.js';
import { fileToDataUrl } from '../lib/image.js';
import { compareReading } from '../lib/report.js';
import { wordDiff, lastSentence } from '../lib/diff.js';

const COMMON = ['I', 'It', 'is', 'a', 'the', 'at', 'on', 'in', 'and', 'my'];

export default function Story() {
  const { pack, settings, go, health, customImage } = useApp();
  const story = pack?.story || { title: 'My story', pages: [] };
  const session = useSession('story');
  const [book, setBook] = useState(null);
  const [i, setI] = useState(0);
  const [view, setView] = useState('edit'); // edit | book
  const [mode, setMode] = useState('tiles'); // tiles | write
  const [busy, setBusy] = useState(false);
  const [pipSays, setPipSays] = useState('');
  const [reading, setReading] = useState(null);

  useEffect(() => {
    kv.get('books', {}).then((b) => setBook(b[pack.id] || { pages: story.pages.map(() => ({ image: null, text: '', corrected: '' })) }));
  }, [pack.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!book) return null;
  const page = book.pages[i] || {};
  const pp = story.pages[i] || {};

  async function save(next) {
    setBook(next);
    const all = await kv.get('books', {});
    all[pack.id] = next;
    await kv.set('books', all);
  }
  const setPage = (patch) => save({ ...book, pages: book.pages.map((p, k) => (k === i ? { ...p, ...patch } : p)) });

  async function askPip() {
    if (!page.text.trim()) return;
    setBusy(true);
    setReading(null);
    try {
      const ctx = await buildCtx(pack, settings, { storyTitle: story.title, storyPage: { prompt: pp.prompt } });
      const r = await chat('story', ctx, [{ role: 'child', text: page.text }]);
      const corrected = r.page_text || page.text;
      setPipSays(r.reply);
      await setPage({ corrected, tip: r.tip_tr || '' });
      // the same page is often sent again after a small change: log the page once per text
      if (book.pages[i]?.lastLogged !== page.text) {
        await events.add({ type: 'story_page', pageIndex: i, text: page.text, corrected: r.page_text, analysis: r.analysis, session, week: pack.id });
        await applyAnalysis(r.analysis, { mode: 'story', text: page.text, session });
        await addStars(1);
      }
      await setPage({ corrected, tip: r.tip_tr || '', lastLogged: page.text });
      // Emma reacts, then reads the super version of the newest sentence
      await speak(r.reply);
      if (wordDiff(page.text, corrected).changed) await speak(lastSentence(corrected), { rate: 0.85 });
      if (book.pages.every((p, k) => (k === i ? page.text : p.text))) markPlanItem('story', settings.daysPerWeek);
    } catch {
      setPipSays('Bağlantı sorunu, tekrar dene.');
    }
    setBusy(false);
  }

  // She reads aloud only her newest sentence (the super version), not the whole page.
  const readTarget = lastSentence(page.corrected || page.text);
  async function onRead(heard) {
    // an empty or one-word transcript means the recording failed (too short, tapped twice…): don't score it
    if (heard.split(/\s+/).filter(Boolean).length < 2) return speak("I couldn't hear you. Tap the mic, read, then tap again.");
    const res = compareReading(readTarget, heard);
    setReading({ ...res, heard });
    await events.add({ type: 'read_aloud', source: 'story', target: readTarget, heard, missed: res.missed, accuracy: res.accuracy, session });
    speak(res.accuracy >= 0.9 ? 'Wow, great reading!' : 'Good try! Listen and read again.');
    if (book.pages.every((p) => p.text)) markPlanItem('story', settings.daysPerWeek);
  }

  if (view === 'book') {
    return (
      <div className="screen">
        <TopBar title={story.title} onBack={() => setView('edit')} module="story" right={<button className="btn small" onClick={() => speak(book.pages.map((p) => p.corrected || p.text).join(' '))}><Icon name="speaker" size={18} /> Read</button>} />
        <div className="book">
          <div className="book-cover card"><h2>{story.title}</h2><p>by {settings.childName}</p></div>
          {book.pages.map((p, k) => (
            <div key={k} className="book-page card">
              {p.image && <img src={p.image} alt="" />}
              <Readable text={p.corrected || p.text} />
            </div>
          ))}
        </div>
      </div>
    );
  }

  const diff = page.corrected ? wordDiff(page.text, page.corrected) : null;

  return (
    <div className="screen">
      <TopBar title={story.title} onBack={() => go('home')} module="story" right={<button className="btn small" onClick={() => setView('book')}><Icon name="book" size={18} /> My book</button>} />
      <div className="tabs">
        {story.pages.map((_, k) => (
          <button key={k} className={`tab ${k === i ? 'active' : ''} ${book.pages[k]?.text ? 'filled' : ''}`} onClick={() => { setI(k); setPipSays(''); setReading(null); }}>
            Page {k + 1}
          </button>
        ))}
      </div>

      <div className="card">
        <p className="prompt" onClick={() => speak(pp.prompt)}><Icon name="speaker" size={18} /> {pp.prompt}</p>
        <p className="tiny muted">{pp.promptTr}</p>
        <label className="image-drop">
          {page.image ? <img src={page.image} alt="" /> : <span className="drop-hint"><Icon name="image" size={34} /><br />Draw on paper, then add a photo<br /><span className="tiny">Kâğıda çiz, fotoğrafını ekle</span></span>}
          <input type="file" accept="image/*" hidden onChange={async (e) => e.target.files[0] && setPage({ image: await fileToDataUrl(e.target.files[0]) })} />
        </label>

        {page.text && mode === 'tiles' && <div className="page-text"><Readable text={page.text} /></div>}

        <div className="mode-switch">
          <button className={`tab ${mode === 'tiles' ? 'active' : ''}`} onClick={() => setMode('tiles')}>Kartlarla kur</button>
          <button className={`tab ${mode === 'write' ? 'active' : ''}`} onClick={() => setMode('write')}>Yazarak</button>
        </div>

        {mode === 'tiles' ? (
          <TileBuilder
            key={`${pack.id}-${i}`}
            tiles={pp.tiles || deriveTiles(pp, pack)}
            common={story.commonTiles || COMMON}
            onAdd={(sentence) => setPage({ text: (page.text ? page.text.trim() + ' ' : '') + sentence, corrected: '' })}
          />
        ) : (
          <>
            <div className="chips">
              {(pp.starters || []).map((s) => (
                <button key={s} className="chip" onClick={() => setPage({ text: (page.text ? page.text + ' ' : '') + s + ' ', corrected: '' })}>{s}</button>
              ))}
            </div>
            <textarea rows={4} value={page.text} onChange={(e) => setPage({ text: e.target.value, corrected: '' })} placeholder="Write your page here…" autoCapitalize="sentences" spellCheck={false} lang="en" autoCorrect="off" />
            {health.stt && (
              <Mic label="Or say it · Ya da söyle" onText={(t) => t && setPage({ text: (page.text ? page.text + ' ' : '') + t, corrected: '' })} prompt={`A child dictating a page of her story: ${pp.prompt}`} />
            )}
          </>
        )}
        <div className="row wrap">
          <button className="btn primary big" onClick={askPip} disabled={busy || !page.text.trim()}>{busy ? 'Reading…' : <>Show {settings.characterName} <Icon name="sparkle" size={20} /></>}</button>
          {page.text && <button className="btn small ghost" onClick={() => setPage({ text: page.text.replace(/\s*[^.!?]+[.!?]*\s*$/, ''), corrected: '' })}>Son cümleyi sil</button>}
        </div>
      </div>

      {(pipSays || page.corrected) && (
        <div className="card pip-help">
          <div className="row">
            <Pip state={busy ? 'thinking' : 'happy'} size={80} customImage={customImage} />
            <p>{pipSays}</p>
          </div>
          {diff?.changed && (
            <>
              <div className="diff-label">Senin cümlen</div>
              <div className="diff-line">{diff.mine.map((x, k) => <span key={k} className={x.del ? 'del' : ''}>{x.w} </span>)}</div>
              <div className="diff-label">✨ Super sentence</div>
              <div className="diff-line">{diff.fixed.map((x, k) => <span key={k} className={x.ins ? 'ins' : ''}>{x.w} </span>)}</div>
              {page.tip && <div className="tiny">💡 {page.tip}</div>}
              <div className="super-actions">
                <button className="btn small" onClick={() => speak(page.text)}><Icon name="speaker" size={18} /> Senin</button>
                <button className="btn small" onClick={() => speak(page.corrected, { rate: 0.85 })}><Icon name="speaker" size={18} /> Super</button>
                <button className="btn small primary" onClick={() => setPage({ text: page.corrected })}><Icon name="check" size={18} /> Kitabıma ekle</button>
              </div>
            </>
          )}
          {health.stt && readTarget && (
            <div className="read-aloud">
              <b><Icon name="speaker" size={18} /> Now read this sentence aloud! · Bu cümleyi sesli oku</b>
              <div className="read-target" onClick={() => speak(readTarget, { rate: 0.85 })}>{readTarget}</div>
              <Mic label="Read aloud" onText={onRead} prompt={readTarget} maxSeconds={25} />
              {reading && (
                <div className="tiny">
                  {reading.missed.length ? <>Practice: {reading.missed.map((w) => <button key={w} className="chip" onClick={() => speak(w, { rate: 0.8 })}><Icon name="speaker" size={18} /> {w}</button>)}</> : <span className="perfect"><Icon name="star" size={18} className="star-icon" /> Perfect!</span>}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// Older packs have no tiles: use the page starters and some of the week's words.
function deriveTiles(pp, pack) {
  const fromStarters = (pp.starters || []).flatMap((s) => s.replace(/\.\.\.|…/g, ' ').split(/\s+/)).filter((w) => w && !/^\W+$/.test(w));
  const vocab = (pack?.vocab || []).map((v) => v.word).slice(0, 12);
  return [...new Set([...fromStarters, ...vocab])];
}

// Build one sentence from tiles (tap to add, tap a placed tile to take it back), plus her own words.
function TileBuilder({ tiles, common, onAdd }) {
  const [sent, setSent] = useState([]);
  const [own, setOwn] = useState('');
  const [ownTiles, setOwnTiles] = useState([]);
  const all = useMemo(() => {
    const seen = new Set();
    const out = [];
    for (const [w, kind] of [...tiles.map((t) => [t, 'page']), ...ownTiles.map((t) => [t, 'own']), ...common.filter((c) => c !== '.').map((c) => [c, 'common'])]) {
      const k = w.toLowerCase();
      if (!seen.has(k)) {
        seen.add(k);
        out.push({ w, kind });
      }
    }
    return out;
  }, [tiles, common, ownTiles]);

  const add = (w) => {
    setSent([...sent, w]);
    speak(w, { rate: 0.9 });
  };
  const finish = () => {
    if (!sent.length) return;
    let s = sent.join(' ').replace(/\s+([,.!?])/g, '$1').trim();
    s = s.charAt(0).toUpperCase() + s.slice(1);
    if (!/[.!?]$/.test(s)) s += '.';
    onAdd(s);
    setSent([]);
  };
  const addOwn = () => {
    const w = own.trim();
    if (!w) return;
    setOwnTiles([...new Set([...ownTiles, w])]);
    setSent([...sent, w]);
    setOwn('');
  };

  return (
    <div className="tile-builder">
      <div className="fixit-built">
        {sent.length ? sent.map((w, k) => <button key={k} className="tile placed" onClick={() => setSent(sent.filter((_, j) => j !== k))}>{w}</button>) : <span className="tiny muted">Kartlara dokunarak cümleni kur · Tap the words</span>}
      </div>
      <div className="tiles">
        {all.map((t) => (
          <button key={t.w} className={`tile ${t.kind === 'common' ? 'common' : t.kind === 'own' ? 'own' : ''}`} onClick={() => add(t.w)}>{t.w}</button>
        ))}
      </div>
      <div className="own-word">
        <input value={own} onChange={(e) => setOwn(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && addOwn()} placeholder="+ kendi kelimen · your own word" autoCapitalize="none" />
        <button className="btn small" onClick={addOwn} disabled={!own.trim()}>+</button>
      </div>
      <div className="super-actions">
        <button className="btn small ghost" onClick={() => setSent(sent.slice(0, -1))} disabled={!sent.length}><Icon name="back" size={16} /> Sil</button>
        <button className="btn small primary" onClick={finish} disabled={!sent.length}><Icon name="check" size={16} /> Cümleyi ekle</button>
      </div>
    </div>
  );
}
