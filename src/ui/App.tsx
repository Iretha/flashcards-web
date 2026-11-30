import StudyClassification from './StudyClassification';
import { classificationLabels } from '../lib/classification';
import AuthMethods from './AuthMethods';
import { ApiTokens } from './ApiTokens';
import { effectiveInstructions } from '../lib/chatgpt';
import AskChatGpt from './AskChatGpt';
import { useEffect, useRef, useState } from 'react';
import type { CSSProperties, SubmitEvent } from 'react';
import MarkdownContent from './MarkdownContent';
import { api, ApiError, signIn, configureStudy, restartStudy } from './api';
import type { Home, Session } from './api';
import { DeckDetail, DeckEditor } from './Decks';
import Import from './Import';
import { defaults } from '../lib/study';
import type { Settings, StudyAction } from '../lib/study';
import { answerSizeLabels, primaryLanguageFirst, reconcileLanguage, selectTranslation } from '../lib/translations';
import CardSources from './CardSources';
import type { Theme } from './theme';
import { readTheme, saveTheme } from './theme';

type Screen = 'library' | 'import' | 'detail' | 'study' | 'tokens' | 'edit';

const answerSizeKey = 'flashcards-web:answer-text-size';
const defaultAnswerSize = 100;
const minAnswerSize = 60;
const maxAnswerSize = 180;
const answerSizeStep = 10;
const buildTimestamp = import.meta.env.PUBLIC_BUILD_TIMESTAMP;
const buildVersion = new Intl.DateTimeFormat('bg-BG', {
  timeZone: 'Europe/Sofia', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
}).format(new Date(buildTimestamp));

function readAnswerSize() {
  try {
    const saved = Number(window.localStorage.getItem(answerSizeKey));
    if (saved >= minAnswerSize && saved <= maxAnswerSize && saved % answerSizeStep === 0) return saved;
  } catch { /* Storage may be unavailable. */ }
  return defaultAnswerSize;
}

function moveFocus(key: string, active: HTMLElement | null) {
  const candidates = [...document.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], summary, pre.code-block')]
    .filter(element => element.getClientRects().length > 0 &&
      (!element.matches('pre.code-block') || element.scrollWidth > element.clientWidth));
  if (!active || !candidates.includes(active)) {
    candidates[0]?.focus();
    return;
  }
  const horizontal = key === 'ArrowLeft' || key === 'ArrowRight';
  const sign = key === 'ArrowUp' || key === 'ArrowLeft' ? -1 : 1;
  const origin = active.getBoundingClientRect();
  let best: HTMLElement | undefined;
  let score = Infinity;
  for (const candidate of candidates) {
    const rect = candidate.getBoundingClientRect();
    const x = rect.x + rect.width / 2 - origin.x - origin.width / 2;
    const y = rect.y + rect.height / 2 - origin.y - origin.height / 2;
    const primary = (horizontal ? x : y) * sign;
    const secondary = Math.abs(horizontal ? y : x);
    if (primary > 2 && primary + secondary * 3 < score) {
      best = candidate;
      score = primary + secondary * 3;
    }
  }
  best?.focus();
}

export default function App() {
  const [theme, setTheme] = useState(readTheme);
  useEffect(() => { saveTheme(theme); }, [theme]);
  const [home, setHome] = useState<Home | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const [error, setError] = useState('');
  const [screen, setScreen] = useState<Screen>('library');
  const [selected, setSelected] = useState<string[]>([]);
  const [detail, setDetail] = useState('');
  const [create, setCreate] = useState(false);
  const [settings, setSettings] = useState<Settings>(defaults);
  const [session, setSession] = useState<Session | null>(null);
  const [answerSize, setAnswerSize] = useState(readAnswerSize);
  const [now, setNow] = useState(Date.now);
  const stage = useRef<HTMLElement>(null);
  const deck = home?.decks.find(item => item.id === detail);

  useEffect(() => {
    try { window.localStorage.setItem(answerSizeKey, String(answerSize)); }
    catch { /* Keep the current size in memory if storage is unavailable. */ }
  }, [answerSize]);

  const themeUser = useRef<string | null>(null);
  const loginThemeChoice = useRef<Theme | null>(null);
  function chooseTheme(next: Theme) {
    if (!home) loginThemeChoice.current = next;
    setTheme(next);
    saveTheme(next, home?.username);
  }
  function applyHome(result: Home) {
    if (themeUser.current !== result.username) {
      themeUser.current = result.username;
      const savedTheme = loginThemeChoice.current ?? readTheme(result.username);
      loginThemeChoice.current = null;
      setTheme(savedTheme);
      saveTheme(savedTheme, result.username);
    }
    setHome(result);
    setSession(result.session);
    setSelected(current => current.filter(id => result.decks.some(deck => deck.id === id)));
    return result;
  }

  async function reload() {
    return applyHome(await api<Home>('home'));
  }

  useEffect(() => {
    if (!home) return;
    let cancelled = false;
    let checking = false;
    async function refreshAccess() {
      if (inFlight.current || checking) return;
      checking = true;
      try {
        const result = await api<Home>('home');
        if (!cancelled && !inFlight.current) applyHome(result);
      } catch (problem) {
        if (!cancelled && problem instanceof ApiError && problem.status === 401) {
          setHome(null);
          themeUser.current = null;
          setSession(null);
        }
      } finally { checking = false; }
    }
    const interval = window.setInterval(() => void refreshAccess(), 5000);
    window.addEventListener('focus', refreshAccess);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
      window.removeEventListener('focus', refreshAccess);
    };
  }, [Boolean(home)]);

  useEffect(() => {
    void reload().then(result => {
      setSettings(result.settings);
      setSelected(result.decks.filter(deck => result.session?.deckIds.includes(deck.id)).map(deck => deck.id));
    }).catch(problem => {
      if (!(problem instanceof ApiError && problem.status === 401)) setError(String(problem.message ?? problem));
    }).finally(() => setLoaded(true));
  }, []);

  async function run(work: () => Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError('');
    try { await work(); }
    catch (problem) {
      setError(problem instanceof Error ? problem.message : 'The request failed.');
      if (problem instanceof ApiError && problem.status === 401) {
        setHome(null);
          themeUser.current = null;
        setSession(null);
        setScreen('library');
      }
      if (problem instanceof ApiError && problem.status === 409) {
        try { await reload(); } catch { /* Keep the original error visible. */ }
      }
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  async function send(action: StudyAction, current: Session, values?: object) {
    const next = await api<Session>('study/action', { action, id: current.id, version: current.version, ...values });
    setSession(next);
    if (action === 'language') setSettings(previous => ({ ...previous, language: next.language }));
    if (action === 'answersOpen' || action === 'resume') setSettings(previous => ({ ...previous, answersOpen: next.answersOpen }));
    setNow(Date.now());
    if (next.status !== 'ACTIVE') await reload();
    return next;
  }

  function studyAction(action: StudyAction, values?: object) {
    if (!session || inFlight.current || (session.status !== 'ACTIVE' && !(session.status === 'COMPLETE' && ['previous', 'next'].includes(action)))) return;
    void run(async () => { await send(action, session, values); });
  }

  function exitStudy() {
    void run(async () => {
      if (session?.status === 'ACTIVE') await send('pause', session);
      if (document.fullscreenElement) await document.exitFullscreen();
      setScreen('library');
      await reload();
    });
  }

  const deadline = session?.deadline;
  useEffect(() => {
    if (screen !== 'study' || !deadline) return;
    const interval = window.setInterval(() => setNow(Date.now()), 200);
    return () => window.clearInterval(interval);
  }, [screen, deadline]);
  useEffect(() => {
    if (screen === 'study' && deadline && now >= deadline && !busy && !error) studyAction('timeout');
  }, [screen, deadline, now, busy, error]);
  useEffect(() => {
    if (screen === 'study') stage.current?.focus();
  }, [screen]);

  useEffect(() => {
    function keyboard(event: KeyboardEvent) {
      if (event.defaultPrevented) return;
      const element = event.target instanceof HTMLElement ? event.target : null;
      if (element?.closest('.study-classification') && !['Escape', 'Back', 'BrowserBack', 'GoBack'].includes(event.key)) return;
      if (element?.matches('input:not([type=checkbox]):not([type=file]), textarea, select, [contenteditable]')) return;
      if (['Escape', 'Back', 'BrowserBack', 'GoBack'].includes(event.key) && home && screen !== 'library') {
        event.preventDefault();
        if (screen === 'study') exitStudy();
        else setScreen('library');
        return;
      }
      if (element?.matches('pre.code-block') && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
        const step = Math.max(1, Math.round(element.clientWidth / 4));
        const maxScroll = element.scrollWidth - element.clientWidth;
        const nextScroll = Math.max(0, Math.min(maxScroll, element.scrollLeft + (event.key === 'ArrowRight' ? step : -step)));
        if (Math.abs(nextScroll - element.scrollLeft) >= 1) {
          event.preventDefault();
          element.scrollLeft = nextScroll;
          return;
        }
      }
      if (screen === 'study' && session && session.status !== 'INVALIDATED') {
        let action: StudyAction | undefined;
        const interactive = element?.closest('button, input, a, summary, pre.code-block');
        if (!interactive && (event.key === 'ArrowDown' || (event.key === 'ArrowUp' && !complete))) {
          event.preventDefault();
          if (!event.repeat && !busy) {
            if (event.key === 'ArrowUp') toggleStudyAnswer();
            else {
              const metadata = document.querySelector<HTMLDetailsElement>('.study .card-sources');
              if (metadata) metadata.open = !metadata.open;
            }
          }
          return;
        }
        if ((event.key === ' ' || event.key === 'Enter') && !interactive && !complete) action = 'show';
        if (event.key === 'ArrowRight' && !interactive) action = 'next';
        if (event.key === 'ArrowLeft' && !interactive) action = 'previous';
        if (session.status === 'ACTIVE' && event.key.toLowerCase() === 'r') action = 'repeat';
        if (action) {
          event.preventDefault();
          if (!event.repeat) { if (action === 'show') toggleStudyAnswer(); else studyAction(action); }
          return;
        }
      }
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) {
        event.preventDefault();
        moveFocus(event.key, element);
      }
    }
    window.addEventListener('keydown', keyboard);
    return () => window.removeEventListener('keydown', keyboard);
  });

  function submitSignIn(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    void run(async () => {
      const result = applyHome(await signIn(fields.get('username'), fields.get('code')));
      setSettings(result.settings);
      setSelected(result.decks.filter(deck => result.session?.deckIds.includes(deck.id)).map(deck => deck.id));
    });
  }

  function resume() {
    void run(async () => {
      let saved = await api<Session | null>('study');
      if (saved?.status === 'ACTIVE') saved = await send('resume', saved, { answersOpen: settings.answersOpen ?? false });
      setSession(saved);
      if (saved) setSettings(previous => ({ ...previous, language: saved.language }));
      setNow(Date.now());
      setScreen('study');
    });
  }

  const selectedDecks = home?.decks.filter(item => selected.includes(item.id)) ?? [];
  const total = selectedDecks.reduce((sum, item) => sum + item.total, 0);
  const translations = session?.card?.translations ?? {};
  const availableLanguages = primaryLanguageFirst([...new Set(selectedDecks.flatMap(deck => deck.supportedLanguages))], selectedDecks[0]?.primaryLanguage);
  const selectedLanguage = selectTranslation(translations, session?.language ?? settings.language, session?.card?.primaryLanguage ?? 'en', session?.card?.classificationMetadata.cardType);
  const answerVisible = Boolean(session?.revealed);
  const sizeLabels = answerSizeLabels[(session?.language ?? settings.language) === 'bg' ? 'bg' : 'en'];
  const activeCard = session?.card;
  const complete = session?.status === 'COMPLETE';
  const studyClassification = session?.applied && <StudyClassification key={session.id}
    session={{ ...session, applied: session.applied }} busy={busy} deckTitle={activeCard?.title}
    apply={(draft, applied) => void run(async () => {
      setSession(await configureStudy({ id: session.id, version: session.version, ...draft }));
      setNow(Date.now());
      applied();
    })}
    restart={() => void run(async () => {
      setSession(await restartStudy(session));
      setNow(Date.now());
      stage.current?.focus();
    })} />;
  const availableKey = availableLanguages.join(',');
  useEffect(() => {
    setSettings(current => ({ ...current, language: reconcileLanguage(current.language, availableLanguages) }));
  }, [availableKey]);
  const toggleStudyAnswer = () => studyAction('show');

  const themeButton = (<button type="button" className="theme-switch" title="Toggle Dark / Light theme" aria-label="Toggle Dark / Light theme" onClick={() => {
        const next = theme === 'dark' ? 'light' : 'dark';
        chooseTheme(next);
      }}>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          {theme === 'dark' ? <><circle cx="12" cy="12" r="4" /><path d="M12 2v2m0 16v2M2 12h2m16 0h2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42" /></> : <path d="M20.9 13.1A9 9 0 0 1 10.9 3.1a9 9 0 1 0 10 10Z" />}
        </svg>
      </button>);
  return <div className="shell">
    <header className="top">
      <a className="brand" href="/" onClick={event => {
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        if (busy) return;
        setCreate(false);
        if (screen === 'study') exitStudy();
        else setScreen('library');
      }}><span aria-hidden="true" className="logo">▱</span> Flashcards</a>
      {(!home || screen === 'study') && themeButton}

      {home && screen !== 'study' && <div className="row account-actions">
        <details className="settings-menu" onKeyDown={event => {
        if (event.key === 'Escape') { event.currentTarget.open = false; event.currentTarget.querySelector('summary')?.focus(); }
      }} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false; }}>
        <summary aria-label="Settings" title="Settings">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="m9 3-1 3-3 1-2 3 2 2-1 3 3 3 3-1 2 2 3-2 1-3 3-1v-4l-3-1-1-3z"/><circle cx="12" cy="11" r="3"/></svg>
          <svg className="settings-chevron" width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m4 6 4 4 4-4" /></svg>
        </summary>
        <div className="settings-dropdown"><button type="button" onClick={event => {
          event.currentTarget.closest('details')?.removeAttribute('open'); setScreen('tokens');
        }}>API Tokens</button><button onClick={() => void run(async () => { await api('logout', { scope: 'all' }); window.location.reload(); })}>Sign out all devices</button><a className="button" href="/api/export">Export backup</a></div>
      </details>
        <button type="button" disabled={busy} aria-label="Reload" title="Reload decks, cards and the interface" onClick={() => {
          const url = new URL(window.location.href);
          url.searchParams.set('_reload', Date.now().toString());
          window.location.replace(url.toString());
        }}><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M20 7v5h-5M4 17v-5h5"/><path d="M6 7a7 7 0 0 1 12-1l2 3M4 15l2 3a7 7 0 0 0 12-1"/></svg></button>

        {themeButton}
        <button className="sign-out" aria-label={'Sign out ' + home.username} title="Sign out" disabled={busy} onClick={() => void run(async () => {
          await api('logout', {});
          setHome(null);
          themeUser.current = null;
          setSession(null);
          setSelected([]);
          setCreate(false);
          setScreen('library');
        })}><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 4H4v16h5M10 12h11m-4-4 4 4-4 4"/></svg><span>{home.username}</span></button></div>}
    </header>
    <main aria-busy={busy}>
      {home && <AuthMethods signedIn={true} onLogin={reload} />}
      {home && screen === 'tokens' && <div className="stack"><div><button onClick={() => setScreen('library')}>Back to library</button></div><ApiTokens key={home.username} /><ApiTokens key={home.username + 'mcp'} personalMcp /></div>}
      {error && <p className="error" role="alert">{error}</p>}
      {!loaded && <p role="status">Loading Flashcards…</p>}
      {loaded && !home && <section className="panel login stack">
        <h1>Sign in</h1>
        <AuthMethods signedIn={false} onLogin={reload} />
        <h2>Existing login</h2>
        <form className="stack" method="post" onSubmit={submitSignIn}>
          <label>Username<input name="username" autoComplete="username" required maxLength={64} /></label>
          <label>Access code<input name="code" type="password" autoComplete="current-password" required maxLength={256} /></label>
          <button className="primary" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
        </form>
      </section>}
      {home && screen === 'import' && <div className="stack">
        <div><button onClick={() => setScreen('library')}>Back to library</button></div>
        <Import decks={home.decks} run={run} reload={reload} busy={busy} />
      </div>}
      {home && screen === 'edit' && <section className="panel stack">
        <div><button onClick={() => setScreen('library')}>Back to library</button></div>
        {deck?.permissions.canEdit ? <DeckEditor key={deck.id} deck={deck} busy={busy} save={data => void run(async () => {
          await api('deck', data); await reload(); setScreen('library');
        })} close={() => setScreen('library')} /> : <p>Deck unavailable for editing.</p>}
      </section>}
      {home && screen === 'detail' && (deck
        ? <DeckDetail key={deck.id} deck={deck} busy={busy} run={run} reload={reload} edit={() => setScreen('edit')} close={() => setScreen('library')} />
        : <button onClick={() => setScreen('library')}>Back to library</button>)}
      {home && screen === 'library' && <div className="workspace">
        <section className="panel stack">
          <div className="between">
            <h1>Deck library</h1>
            <div className="row"><button onClick={() => setCreate(true)}>New deck</button><button onClick={() => setScreen('import')}>Import Markdown</button></div>
          </div>
          {create && <DeckEditor busy={busy} save={data => void run(async () => {
            await api('deck', data);
            setCreate(false);
            await reload();
          })} close={() => setCreate(false)} />}
          {home.decks.length === 0 && <p className="muted">Create a deck or import Markdown to start studying.</p>}
          {home.decks.map(item => <article className="item stack" key={item.id}>
            <div className="between">
              <label className="check"><input type="checkbox" checked={selected.includes(item.id)} onChange={event => {
                setSelected(current => event.target.checked ? [...current, item.id] : current.filter(id => id !== item.id));
              }} /> <strong>{item.title}</strong></label>
              <div className="row">
                <button onClick={() => { setDetail(item.id); setScreen('detail'); }}>View deck</button>
                {item.permissions.canEdit && <button disabled={busy} onClick={() => { setDetail(item.id); setScreen('edit'); }}>Edit deck</button>}
              </div>
            </div>
            {item.description && <p>{item.description}</p>}
            <p className="muted">{item.visibility === 'PRIVATE' ? 'Private' : 'Shared'} · {item.total} cards · {item.presentations} presentations</p>
          </article>)}
        </section>
        <section className="panel stack">
          <h2>Study setup</h2>
          {session?.status === 'INVALIDATED' && <p className="muted">The previous session needs a restart after an application, deck or progress change.</p>}
          <p>{total} cards selected. Every selected card appears in the first cycle.</p>
          <div className="row" role="group" aria-label="Study language">
            {availableLanguages.map(language => <button key={language} aria-pressed={settings.language === language}
              onClick={() => setSettings({ ...settings, language })}>{language.toUpperCase()}</button>)}
          </div>
          <label>Question order<select value={settings.order} onChange={event => setSettings({ ...settings, order: event.target.value as Settings['order'] })}>
            <option value="SEQUENTIAL">Deck order</option><option value="RANDOM">Random</option>
          </select></label>

          <label className="check"><input type="checkbox" checked={settings.answersOpen ?? false} onChange={event => setSettings({ ...settings, answersOpen: event.target.checked })} />Show answers by default</label>
          <label className="check"><input type="checkbox" checked={settings.timer} onChange={event => setSettings({ ...settings, timer: event.target.checked })} />Enable timer</label>
          <label>Seconds per question<input type="number" min={1} max={3600} value={settings.seconds || ''} disabled={!settings.timer} onChange={event => setSettings({ ...settings, seconds: Number(event.target.value) })} /></label>
          <div className="session-start-actions">
          {session && session.status !== 'INVALIDATED' && <button className="primary" disabled={busy} onClick={resume}>{session.status === 'COMPLETE' ? 'Review completed session' : 'Resume session'}</button>}
          <button className="primary" disabled={busy || !total} onClick={() => {
            if (session?.status === 'ACTIVE' && !window.confirm('Replace the current study session?')) return;
            void run(async () => {
              const next = await api<Session>('study/start', {
                decks: selected, settings: settings.timer ? settings : { ...settings, seconds: settings.seconds || 30 },
                version: session?.version ?? 0,
              });
              setSession(next);
              setNow(Date.now());
              setScreen('study');
            });
          }}>{session?.status === 'ACTIVE' ? 'Start new session' : 'Start studying'}</button>
          </div>
        </section>
      </div>}
      {home && screen === 'study' && <section className={activeCard ? 'panel study stack study-active' : 'panel study stack'} ref={stage} tabIndex={-1}
        style={{ '--answer-scale': answerSize / 100 } as CSSProperties}>
        {complete && <h1>Session complete</h1>}
        {activeCard && session ? <>
          <div className="study-session-controls" style={{ display: 'contents' }}>
          <div className="between" style={{ justifyContent: 'flex-end' }}>
            <div className="study-toolbar" role="group" aria-label="Study controls">
              <div className="row language-controls" role="group" aria-label="Study language">
                {primaryLanguageFirst(session.availableLanguages, session.card?.primaryLanguage).map(language => <button key={language} disabled={busy || complete} aria-pressed={session.language === language}
                  onClick={() => studyAction('language', { language })}>{language.toUpperCase()}<span className="study-sidebar-tooltip" role="tooltip" aria-hidden="true">{language.toUpperCase()}</span></button>)}
              </div>
          <div className="answer-size-sidebar" role="group" aria-label={sizeLabels.group}>
            {[
              { text: 'A−', label: sizeLabels.decrease, disabled: answerSize === minAnswerSize,
                run: () => setAnswerSize(size => Math.max(minAnswerSize, size - answerSizeStep)) },
              { text: `${answerSize}%`, label: sizeLabels.reset, disabled: answerSize === defaultAnswerSize,
                run: () => setAnswerSize(defaultAnswerSize) },
              { text: 'A+', label: sizeLabels.increase, disabled: answerSize === maxAnswerSize,
                run: () => setAnswerSize(size => Math.min(maxAnswerSize, size + answerSizeStep)) },
            ].map(({ text, label, disabled, run }) => <button key={label} type="button"
              aria-label={label} aria-disabled={disabled} onClick={() => { if (!disabled) run(); }}>
              {text}
              <span className="study-sidebar-tooltip" role="tooltip" aria-hidden="true">{label}</span>
            </button>)}
          </div>
              <div className="study-session-actions" role="group" aria-label="Session actions">
              <button type="button" aria-label="Refresh for latest version" onClick={() => void run(async () => {
                if (session?.status === 'ACTIVE') await send('pause', session);
                const url = new URL(window.location.href);
                url.searchParams.set('_reload', String(Date.now()));
                window.location.replace(url.toString());
              })} disabled={busy}>
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 7v5h-5M4 17v-5h5M6 7a7 7 0 0 1 12-1l2 3M4 15l2 3a7 7 0 0 0 12-1" /></svg>
                <span className="study-sidebar-tooltip" role="tooltip" aria-hidden="true">Refresh for latest version</span>
              </button>
              {deadline !== null && deadline !== undefined && <span className="timer" role="timer" aria-label="Seconds remaining">{Math.max(0, Math.ceil((deadline - now) / 1000))}s</span>}
              {session.paused && <button disabled={busy} onClick={() => studyAction('resume')}>Resume timer<span className="study-sidebar-tooltip" role="tooltip" aria-hidden="true">Resume timer</span></button>}
              {document.fullscreenEnabled && <button aria-label="Toggle fullscreen" onClick={() => void run(async () => {
                if (document.fullscreenElement) await document.exitFullscreen();
                else await stage.current?.requestFullscreen();
              })}><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5" /></svg><span className="study-sidebar-tooltip" role="tooltip" aria-hidden="true">Toggle fullscreen</span></button>}
              <button disabled={busy} aria-label="Pause / Exit" onClick={exitStudy}><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M8 5v14M16 5v14" /></svg><span className="study-sidebar-tooltip" role="tooltip" aria-hidden="true">Pause / Exit</span></button>
              </div>
            </div>
          </div>
          </div>
          <div className="study-deck-context" style={{ display: 'contents' }}>
          {!session.applied && <p className="muted study-note">{activeCard.title}</p>}
          {studyClassification}
          {error && <button disabled={busy} onClick={() => void run(async () => {
            setSession(await api<Session>('study'));
            setNow(Date.now());
          })}>Reload session</button>}
          {!session.applied && <div className="study-deck-row">
            <span role="status" style={{ display: 'inline-block', marginTop: '.35rem', padding: '.25rem .65rem', borderRadius: '.5rem', background: 'var(--accent)', color: 'var(--accent-text)', fontWeight: 700 }}>{session.remaining} remaining {session.historical && '· History'}</span>
          </div>}
          </div>
          <hr className="study-context-divider" aria-hidden="true" style={{ border: 0, borderTop: '1px solid var(--border)', margin: '.5rem 0', width: '100%' }} />
          <div className="study-card-content" style={{ display: 'contents' }}>
          <div className="study-card-actions">
              {home.decks.find(deck => deck.id === activeCard.deck_id)?.permissions.canEdit &&
                <button type="button" className="danger study-delete" aria-label="Delete question" disabled={busy} onClick={() => {
                  if (!window.confirm('Permanently delete this question and all its translations from the deck? This cannot be undone.')) return;
                  void run(async () => {
                    await api('card', { deck: activeCard.deck_id, id: activeCard.id, method: 'delete' });
                    await reload();
                    setNow(Date.now());
                  });
                }}>
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7" /></svg>
                  <span className="study-sidebar-tooltip" role="tooltip" aria-hidden="true">Delete question</span>
                </button>}
            <div className="study-card-toggles">
            <label className="answer-toggle">
              <input type="checkbox" role="switch" checked={session.answersOpen} disabled={busy || complete} onChange={event => studyAction('answersOpen', { answersOpen: event.target.checked })} />
              <span className="answer-toggle-track" aria-hidden="true" />
              <span>{session.language === 'bg' ? 'Автоматичен отговор' : 'Auto-show answer'}</span>
            </label>
            <label className="answer-toggle">
              <input type="checkbox" role="switch" checked={session.repeat} disabled={busy || complete} onChange={() => studyAction('repeat')} />
              <span className="answer-toggle-track" aria-hidden="true" />
              <span>Repeat</span>
            </label>
            </div>
          </div>
          {!selectedLanguage.translation && <p role="alert">Primary language content is missing or incomplete. Edit this card before studying.</p>}
          <div className="study-question-row">
          {activeCard.classificationMetadata?.provenance?.sources[0] && <a className="question-source-link"
            href={activeCard.classificationMetadata.provenance.sources[0].sourceUrl} target="_blank" rel="noopener noreferrer"
            aria-label="Open question source in a new tab" title={activeCard.classificationMetadata.provenance.sources[0].sourceName + ' (opens in a new tab)'}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M10 13a5 5 0 0 0 7 .1l3-3a5 5 0 0 0-7.1-7.1l-1.7 1.7" />
              <path d="M14 11a5 5 0 0 0-7-.1l-3 3a5 5 0 0 0 7.1 7.1l1.7-1.7" />
            </svg>
          </a>}
          <div className="study-question markdown" role="heading" aria-level={1} lang={selectedLanguage.language}>
            <MarkdownContent>{selectedLanguage.translation?.question}</MarkdownContent>
            {activeCard.classificationMetadata.provenance && <span className="question-occurrences" title="Independent interview occurrences">({activeCard.classificationMetadata.occurrenceCount})</span>}
          </div>
          </div>
          {selectedLanguage.fallback && <p className="muted study-note" role="status">{session.language.toUpperCase()} unavailable — showing {selectedLanguage.language.toUpperCase()}</p>}
          <details className="answer-panel" open={answerVisible}>
            <summary aria-controls="study-answer" aria-disabled={busy || complete} onClick={event => { event.preventDefault(); if (!busy && !complete) toggleStudyAnswer(); }}>Answer <AskChatGpt question={selectedLanguage.translation?.question ?? ''} language={session.language} instructions={effectiveInstructions(home.decks.find(deck => deck.id === activeCard.deck_id) ?? {}, session.language)} /></summary>
            <div id="study-answer" className="answer markdown" lang={selectedLanguage.language}>{selectedLanguage.translation && !selectedLanguage.translation.answer.trim() ? <span>—</span> : <MarkdownContent>{selectedLanguage.translation?.answer}</MarkdownContent>}
              {activeCard.classificationMetadata?.answerReferences?.length ? <details><summary>Answer references</summary>{activeCard.classificationMetadata.answerReferences.map((reference, index) => <p key={index}><a href={reference.url} target="_blank" rel="noopener noreferrer">{reference.title}</a></p>)}</details> : null}
            </div>
          </details>
          <CardSources key={activeCard.id} metadata={activeCard.classificationMetadata} topics={activeCard.topics} language={session.language}>
            {selectedLanguage.translation?.questionDetails && <div className="markdown question-details">{activeCard.classificationMetadata.cardType === 'task' && <h3>{classificationLabels[session.language === 'bg' ? 'bg' : 'en'].taskSpecification}</h3>}<MarkdownContent>{selectedLanguage.translation.questionDetails}</MarkdownContent></div>}
          </CardSources>
          <div className="study-navigation actions">
            <button disabled={busy || !session.hasPrevious} onClick={() => studyAction('previous')}><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M19 12H5m7-7-7 7 7 7" /></svg>Prev</button>
            <div className="study-navigation-next">
              <button disabled={busy} onClick={() => studyAction('next')}>Next<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12h14m-7-7 7 7-7 7" /></svg></button>
            </div>
          </div>
          {complete && <button onClick={exitStudy}>Back to library</button>}
          </div>
        </> : <>
          {!complete && <h1>{session?.applied && session.eligibleTotal === 0 ? 'No cards match the applied filters' : 'Session unavailable'}</h1>}
          {complete && session?.applied && session.eligibleTotal === 0 && <p role="status">No cards match the applied filters.</p>}
          <div className="study-deck-context" style={{ display: 'contents' }}>{studyClassification}</div>
          <button onClick={exitStudy}>Back to library</button>
        </>}
      </section>}
    </main>
    <footer className="version-footer">
      <time className="build-version" dateTime={buildTimestamp} title="Дата и час на изграждане • Europe/Sofia">
        v{buildVersion}
      </time>
    </footer>
  </div>;
}

