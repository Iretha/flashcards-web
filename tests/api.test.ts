import { splitSql } from './sql';
import { setThirdPartyAccess, resolveThirdPartyPermissions } from '../src/server/third-party-access';
import { mcp } from '../src/server/mcp';
import { tokens } from '../src/server/tokens';
import { authenticateClient } from '../src/server/auth';
import { v5Fixture } from './fixtures/v5';
import { readFileSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { convertV4MiniflareOptions, Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { handle } from '../src/server/api';
import { defaults } from '../src/lib/study';
import { parseMarkdown } from '../src/lib/markdown';
import { selectTranslation } from '../src/lib/translations';
import type { Deck, Preview, Card, Session, Home } from '../src/ui/api';

const origin = 'https://cards.example';
const accessCode = 'test-fixture';
const rows = (start: number, end: number) => Array.from({ length: end - start + 1 }, (_, index) => {
  const n = start + index;
  return '## Question ' + n + '\n\nAnswer ' + n;
}).join('\n\n---\n\n');
const jmm = (count: number) => '---\ndeckId: jmm\ntitle: Java Memory Model\n---\n' + rows(1, count);
const concurrency = '---\ndeckId: concurrency\ntitle: Concurrency\n---\n## Locks\n\nA lock limits access.';
const structured = (body: string) => '---\ndeckId: bilingual\ntitle: Bilingual\nprimaryLanguage: bg\nsupportedLanguages: [bg, en]\nformatVersion: 5\n---\n' + body.replace(/(## card: [^\n]+\n)/g, '$1### cardType: question\n### topics\n- Testing\n### provenance\ntype: generated\nsources: []\n');
const bg = '### bg\n#### question\nКакво е ключалка?\n#### answer\nОграничава достъпа.';
const en = '### en\n#### question\nWhat is a lock?\n#### answer\nIt restricts access.';

let runtime: Miniflare;
let db: D1Database;
beforeAll(async () => {
  runtime = new Miniflare(convertV4MiniflareOptions({
    modules: true, script: 'export default { fetch() { return new Response("OK"); } }',
    d1Databases: { DB: 'test' },
  }));
  db = await runtime.getD1Database('DB') as unknown as D1Database;
  const migrations = ['0001_initial.sql', '0002_progress.sql'].flatMap(file =>
    readFileSync(new URL('../migrations/' + file, import.meta.url), 'utf8').trim()
      .split(/;\s*(?=CREATE (?:TABLE|INDEX|TRIGGER))/),
  );
  await db.batch(migrations.map(statement => db.prepare(statement)));
  await db.batch([
    db.prepare("INSERT INTO users(id, username, username_key, created_at, last_login_at) VALUES ('migrated', 'Migrated', 'migrated', 0, 0)"),
    db.prepare("INSERT INTO decks(id, owner_id, title, description, visibility, created_at, updated_at) VALUES ('old-deck', 'migrated', 'Old', '', 'PRIVATE', 0, 0)"),
    db.prepare("INSERT INTO cards VALUES ('old-card', 'old-deck', 'old-stable-key', 'въпрос?', 'Въпрос?', 'Отговор.', 0, 0, 0)"),
    db.prepare("INSERT INTO study_events VALUES ('old-event', 'migrated', 'old-session', 'old-card', 'old-deck', 'SHOWN', 1)"),
    db.prepare("INSERT INTO study_sessions VALUES ('old-session', 'migrated', '[\"old-deck\"]', 'SEQUENTIAL', 0, 30, 'old-card', ?, 'ACTIVE', 7, NULL, 0, 0)")
      .bind(JSON.stringify({ queue: [{ id: 'old-card', failed: 0, visits: 1 }], history: ['old-card'], cursor: 0, current: 'old-card', revealed: true, deadline: null, remainingMs: null })),
  ]);
  for (const file of ['0003_bilingual.sql', '0004_card_metadata.sql', '0005_v3.sql', '0006_chatgpt.sql', '0007_management_api.sql', '0008_deck_languages.sql', '0009_deck_collaborators.sql', '0010_personal_api_tokens.sql', '0011_api_token_description.sql', '0012_parallel_auth.sql', '0013_mcp_token_purpose.sql', '0014_deck_third_party_access.sql', '0015_card_search_fts.sql', '0016_fts_consistency_recovery.sql', '0017_mcp_card_idempotency.sql', '0018_canonical_content.sql', '0019_search_details.sql','0020_native_search.sql','0021_card_classification.sql']) {
    if (file === '0008_deck_languages.sql') {
      await db.batch([
        db.prepare("INSERT INTO decks(id, owner_id, title, description, visibility, created_at, updated_at) VALUES ('migration-mixed', 'migrated', 'Mixed originals', '', 'PRIVATE', 0, 0)"),
        db.prepare("INSERT INTO decks(id, owner_id, title, description, visibility, created_at, updated_at) VALUES ('migration-empty', 'migrated', 'Empty', '', 'PRIVATE', 0, 0)"),
        ...['en', 'bg'].map(code => db.prepare(`INSERT INTO cards(id, deck_id, stable_key, question_key, question, answer, position, created_at, updated_at, primary_language, translations)
          VALUES (?, 'migration-mixed', ?, ?, ?, 'Answer', 0, 0, 0, ?, ?)`)
          .bind('migration-' + code, code, code, code, code, JSON.stringify({ [code]: { question: code, answer: 'Answer' }, de: { question: 'DE ' + code, answer: 'Antwort' } }))),
        db.prepare("INSERT INTO card_progress(user_id, card_id, times_shown) VALUES ('migrated', 'migration-bg', 9)"),
      ]);
    }
    if (file === '0010_personal_api_tokens.sql') {
      await db.prepare('INSERT INTO api_tokens(token_hash,user_id,can_write,expires_at) VALUES (?,?,?,?)')
        .bind(createHash('sha256').update('fc_' + 'a'.repeat(64)).digest('hex'), 'migrated', 1, 4102444800000).run();
    }
    const sql = readFileSync(new URL('../migrations/' + file, import.meta.url), 'utf8');
    await db.batch((file==='0020_native_search.sql'||file==='0021_card_classification.sql' ? splitSql(sql) : (file==='0015_card_search_fts.sql'||file==='0016_fts_consistency_recovery.sql') ? sql.trim().split(/;\s*(?=CREATE)/) : sql.split(';').filter(statement => statement.trim())).map(statement => db.prepare(statement)));
  }
});
afterAll(async () => { await runtime?.dispose(); });

describe('external management API', () => {
  it('authorizes scoped clients and manages decks and bilingual cards in D1', async () => {
    const owner = await apiToken('api-owner');
    const reader = await apiToken('api-owner', 0);
    const other = await apiToken('api-other');
    const expired = await apiToken('api-other', 1, 0);
    expect((await apiRequest('', 'decks')).status).toBe(401);
    expect((await apiRequest(expired, 'decks')).status).toBe(401);
    expect((await apiRequest(reader, 'decks', 'POST', {})).status).toBe(403);
    const createDeck = () => apiRequest(owner, 'decks', 'POST', { title: 'Geography', source_key: 'geography', primaryLanguage: 'bg', supportedLanguages: ['bg', 'en'] }, { 'Idempotency-Key': 'geo' });
    const decks = await Promise.all([createDeck(), createDeck()]);
    expect(decks.map(r => r.status).sort()).toEqual([200, 201]);
    const deck = await apiData(decks[0]);
    expect(await apiData(decks[1])).toEqual(deck);
    const route = 'decks/' + deck.id;
    expect(await apiData(await apiRequest(reader, 'decks'))).toEqual([deck]);
    expect((await apiRequest(other, route)).status).toBe(404);
    const share = await apiRequest(owner, route, 'PATCH', { visibility: 'SHARED', description: 'Rivers', chatgpt_en: 'Explain geography.' }, { 'If-Match': '"0"' });
    expect(share.status).toBe(200);
    expect(await apiData(await apiRequest(other, route))).toMatchObject({ owned: false, description: 'Rivers', revision: 1 });
    const cards = route + '/cards';
    expect((await apiRequest(other, cards, 'POST', {})).status).toBe(403);
    const content = { topics: ['RIVERS'], priority: 1, likelihood: 5, creationMode: 'MANUAL', import_key: 'xy', primary_language: 'bg', difficulty: 2, translations: {
      bg: { question: 'Къде се влива Дунав?', answer: 'В Черно море.' },
      en: { question: 'Where does the Danube end?', answer: 'The Black Sea.', questionDetails: 'The Danube Delta.' },
    } };
    const create = () => apiRequest(owner, cards, 'POST', content, { 'Idempotency-Key': 'danube' });
    const copies = await Promise.all([create(), create()]);
    expect(copies.map(r => r.status).sort()).toEqual([200, 201]);
    const card = await apiData(copies[0]);
    expect(await apiData(copies[1])).toEqual(card);
    expect(card).toMatchObject({ ...content, metadata: {cardType: 'question'}, revision: 2 });
    const item = cards + '/' + card.id;
    for (const suffix of ['', '?q=', '?q=' + encodeURIComponent(' \t ')]) {
      expect(await apiData(await apiRequest(owner, cards + suffix))).toEqual([card]);
      expect((await apiRequest('', cards + suffix)).status).toBe(401);
    }
    for (const q of ['a', 'ab', '\u{1f600}', '\u{1f600}\u{1f600}', '  ab  ']) {
      expect((await apiRequest(owner, cards + '?q=' + encodeURIComponent(q))).status).toBe(400);
    }
    for (const q of [card.id, content.import_key, '  Black Sea  ']) {
      expect(await apiData(await apiRequest(owner, cards + '?q=' + encodeURIComponent(q)))).toEqual([card]);
    }

    expect(await apiData(await apiRequest(other, item))).toEqual(card);
    expect((await apiRequest(owner, cards + '/missing')).status).toBe(404);
    for (const q of ['ДУНАВ', 'Black Sea', 'danube delta']) {
      expect(await apiData(await apiRequest(owner, cards + '?q=' + encodeURIComponent(q)))).toEqual([card]);
    }
    expect((await apiRequest(owner, cards, 'POST', { ...content, difficulty: 3 }, { 'Idempotency-Key': 'danube' })).status).toBe(409);
    expect((await apiRequest(owner, cards, 'POST', {
      import_key: content.import_key, translations: { bg: { question: 'Another river?', answer: 'The Rhine.' } },
    }, { 'Idempotency-Key': 'duplicate-key' })).status).toBe(409);
    expect((await apiRequest(owner, cards, 'POST', { ...content, import_key: 'another' }, { 'Idempotency-Key': 'duplicate-question' })).status).toBe(409);
    await db.prepare('INSERT INTO card_progress(user_id, card_id, status, times_shown) VALUES (?, ?, ?, ?)')
      .bind('api-owner', card.id, 'LEARNED', 7).run();
    const edit = (answer: string) => apiRequest(owner, item, 'PATCH', { translations: { en: { answer } } }, { 'If-Match': '"2"' });
    const edits = await Promise.all([edit('It empties into the Black Sea.'), edit('It flows into the Black Sea.')]);
    expect(edits.map(r => r.status).sort()).toEqual([200, 412]);
    const updated = await apiData(edits.find(r => r.status === 200)!);
    expect(updated).toMatchObject({ topics: ['RIVERS'], priority: 1, likelihood: 5, creationMode: 'MANUAL', revision: 3, translations: { bg: content.translations.bg, en: { questionDetails: content.translations.en.questionDetails } } });
    const browser = new Browser();
    await browser.login('api-owner');
    const browserCards = await browser.ok<Card[]>('cards?deck=' + deck.id);
    expect(browserCards).toEqual([expect.objectContaining({ id: card.id, translations: updated.translations, status: 'LEARNED' })]);
    await browser.ok('deck', { id: deck.id, title: 'European rivers', visibility: 'SHARED' });
    expect((await apiRequest(owner, item, 'PATCH', { difficulty: 5 }, { 'If-Match': '"3"' })).status).toBe(412);
    expect(await db.prepare('SELECT status, times_shown FROM card_progress WHERE card_id = ?').bind(card.id).first())
      .toEqual({ status: 'LEARNED', times_shown: 7 });
    expect((await apiRequest(owner, item, 'PATCH', {})).status).toBe(428);
    await db.prepare('DELETE FROM api_tokens WHERE user_id = ?').bind('api-owner').run();
    expect((await apiRequest(owner, 'decks')).status).toBe(401);
    await db.prepare('DELETE FROM users WHERE id = ?').bind('api-owner').run();
  });

  it('validates fields and updates imported v3 cards using the same model', async () => {
    const browser = new Browser();
    await browser.login('api-import');
    const imported = await browser.import(v5Fixture);
    const user = (await db.prepare("SELECT id FROM users WHERE username = 'api-import'").first<{ id: string }>())!;
    const token = await apiToken(user.id);
    const cards = 'decks/' + imported.id + '/cards';
    const original = (await apiData<ApiResource[]>(await apiRequest(token, cards)))[0];
    expect(original.topics.length).toBeGreaterThan(0);
    const patch = await apiRequest(token, cards + '/' + original.id, 'PATCH', { difficulty: 4 }, { 'If-Match': '"' + original.revision + '"' });
    expect(patch.status).toBe(200);
    expect(await apiData(patch)).toMatchObject({ id: original.id, metadata: original.metadata, translations: original.translations, difficulty: 4 });
    const valid = { translations: { en: { question: 'A question?', answer: 'An answer.' } } };
    for (const [body, field] of [
      [{ translations: { fr: {} } }, 'translations.fr.question'],
      [{ translations: { en: { question: 'x'.repeat(2001), answer: 'A' } } }, 'translations.en.question'],
      [{ ...valid, priority: 0 }, 'classification'],
      [{ ...valid, difficulty: 6 }, 'difficulty'],
      [{ ...valid, import_key: 'with spaces' }, 'import_key'],
    ] as const) {
      const response = await apiRequest(token, cards, 'POST', body, { 'Idempotency-Key': 'validation' });
      expect(response.status).toBe(400);
      expect((await response.json() as { error: unknown }).error).toMatchObject({ code: 'validation_error', details: [{ field }] });
    }
  });
});

type ApiResource = { id: string; revision: number; topics: string[]; metadata: { topic: string }; translations: Card['translations'] };

async function apiData<T = ApiResource>(response: Response) {
  expect(response.ok).toBe(true);
  return (await response.json() as { data: T }).data;
}

async function apiToken(user: string, canWrite = 1, expires = Date.now() + 60_000) {
  const token = 'fc_' + randomBytes(32).toString('hex');
  const hash = createHash('sha256').update(token).digest('hex');
  await db.batch([
    db.prepare('INSERT INTO users(id, username, username_key, created_at, last_login_at) VALUES (?, ?, ?, 0, 0) ON CONFLICT(id) DO NOTHING')
      .bind(user, user, user),
    db.prepare('INSERT INTO api_tokens(token_hash, user_id, can_write, expires_at) VALUES (?, ?, ?, ?)').bind(hash, user, canWrite, expires),
  ]);
  return token;
}

function apiRequest(token: string, route: string, method = 'GET', body?: object, headers: Record<string, string> = {}) {
  return handle(new Request(origin + '/api/' + route, {
    method, headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', ...headers },
    body: body && JSON.stringify(body),
  }), db, accessCode);
}

function authored(source: string): string {
 if (/formatVersion: 5/.test(source)) return source;
 const front = /^---\n([\s\S]*?)\n---\n/.exec(source);
 const metadata = front?.[1] ?? '';
 const body = front ? source.slice(front[0].length) : source;
 const primary = /[?-??-?]/u.test(body.split('\n')[0]) ? 'bg' : 'en';
 const cards = body.split(/^## /m).slice(1).map((chunk,index)=>{
  const [question,...answer]=chunk.split('\n');
  return `## card: q${index+1}\n### cardType: question\n### topics\n- Testing\n### provenance\ntype: generated\nsources: []\n### ${primary}\n#### question\n${question}\n#### answer\n${answer.join('\n').replace(/\n---\s*$/,'').trim()}`;
 });
 return `---\nformatVersion: 5\nprimaryLanguage: ${primary}\n${metadata}\n---\n${cards.join('\n')}`;
}

class Browser {
  cookie = '';
  async request<T>(route: string, body?: object, requestOrigin = origin) {
    const response = await handle(new Request(origin + '/api/' + route, {
      method: body ? 'POST' : 'GET',
      headers: { Cookie: this.cookie, Origin: requestOrigin, 'Content-Type': 'application/json', 'CF-Connecting-IP': '192.0.2.1' },
      body: body && JSON.stringify(body),
    }), db, accessCode);
    return { response, data: await response.json() as T };
  }

  async ok<T>(route: string, body?: object) {
    const { response, data } = await this.request<T>(route, body);
    expect(response.status, JSON.stringify(data)).toBe(200);
    return data;
  }

  async login(username: string) {
    const { response, data } = await this.request<{ username: string }>('login', { username, code: accessCode });
    expect(response.status).toBe(200);
    const header = response.headers.get('set-cookie') ?? '';
    expect(header).toMatch(/HttpOnly; Secure; SameSite=Lax/);
    this.cookie = header.split(';')[0];
    return data.username;
  }

  async import(source: string, target = '', choices = {}, links = {}) {
    source = authored(source);
    const preview = await this.ok<Preview>('import/preview', { source, target, links });
    const parsed = parseMarkdown(source);
    const common = parsed.cards.map(card => 'translations' in card ? Object.keys(card.translations) : []);
    const primaryLanguage = parsed.metadata.primaryLanguage ?? (common[0]?.includes('en') && common.every(codes => codes.includes('en')) ? 'en' : common[0]?.[0]);
    const { id } = await this.ok<{ id: string }>('import/apply', {
      ...(primaryLanguage ? { primaryLanguage } : {}),
      source, filename: 'fixture', target, choices, links, visibility: preview.deck?.visibility ?? 'PRIVATE',
      previewId: preview.deck?.id ?? null, revision: preview.deck?.revision ?? null,
    });
    return { id, preview };
  }

  cards(deck: string) { return this.ok<Card[]>('cards?deck=' + deck); }
  home() { return this.ok<Home>('home'); }
  study() { return this.ok<Session>('study'); }
  action(session: Session, action: string, extra = {}) {
    return this.ok<Session>('study/action', { id: session.id, version: session.version, action, ...extra });
  }
}

describe('Workers API with real local D1', () => {
  it('issues a scoped session cookie and requires a valid, unexpired session on home', async () => {
    const browser = new Browser();
    const { response } = await browser.request('login', { username: 'Cookie check', code: accessCode });
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const [cookie, ...attributes] = (response.headers.get('set-cookie') ?? '').split('; ');
    expect(attributes.sort()).toEqual(['HttpOnly', 'Max-Age=2592000', 'Path=/', 'SameSite=Lax', 'Secure']);

    const missing = await browser.request('home');
    expect(missing.response.status).toBe(401);
    expect(missing.data).toEqual({ error: 'Sign in to continue.' });

    browser.cookie = cookie;
    expect((await browser.home()).username).toBe('Cookie check');
    await db.prepare('UPDATE auth_sessions SET expires_at = 0 WHERE user_id = (SELECT id FROM users WHERE username = ?)')
      .bind('Cookie check').run();
    expect((await browser.request('home')).response.status).toBe(401);
  });

  it('logs only the authentication diagnostic fields for login and home', async () => {
    const log = vi.spyOn(console, 'info').mockImplementation(() => {});
    const browser = new Browser();
    try {
      expect((await browser.request('login', { username: 'Diagnostic user', code: accessCode }, 'https://other.example')).response.status).toBe(403);
      expect((await browser.request('login', { username: 'Diagnostic user', code: 'wrong' })).response.status).toBe(401);
      await browser.login('Diagnostic user');
      await browser.home();
      await browser.request('study');
      const issuedCookie = browser.cookie;
      browser.cookie = 'other_cookie=flashcards_session';
      await browser.request('home');
      browser.cookie = 'flashcards_session=malformed';
      await browser.request('home');
      browser.cookie = issuedCookie;
      await db.prepare('UPDATE auth_sessions SET expires_at = 0 WHERE user_id = (SELECT id FROM users WHERE username = ?)')
        .bind('Diagnostic user').run();
      await browser.request('home');
      await db.prepare('DELETE FROM auth_sessions WHERE user_id = (SELECT id FROM users WHERE username = ?)')
        .bind('Diagnostic user').run();
      await browser.request('home');
      expect((await handle(new Request(origin + '/api/home', { method: 'DELETE' }), db)).status).toBe(405);

      const login = { event: 'flashcards.auth', method: 'POST', endpoint: '/api/login', cookieReceived: false, sessionFound: null, sessionExpired: null };
      const home = { event: 'flashcards.auth', method: 'GET', endpoint: '/api/home', status: 401, cookieIssued: false, cookieReceived: true, sessionFound: false, sessionExpired: null };
      expect(log.mock.calls).toEqual([
        [{ ...login, status: 403, cookieIssued: false }],
        [{ ...login, status: 401, cookieIssued: false }],
        [{ ...login, status: 200, cookieIssued: true }],
        [{ ...home, status: 200, sessionFound: true, sessionExpired: false }],
        [{ ...home, cookieReceived: false }],
        [home],
        [{ ...home, sessionExpired: true }],
        [home],
        [{ ...home, method: 'DELETE', status: 405, cookieReceived: false, sessionFound: null }],
      ]);
    } finally {
      log.mockRestore();
    }
  });

  it('rejects missing sessions, cross-origin posts and excessive invalid codes', async () => {
    const browser = new Browser();
    expect((await browser.request('home')).response.status).toBe(401);
    expect((await browser.request('login', { username: 'Owner', code: accessCode }, 'https://other.example')).response.status).toBe(403);
    for (let i = 0; i < 8; i++) {
      expect((await browser.request('login', { username: 'Owner', code: 'wrong' })).response.status).toBe(401);
    }
    expect((await browser.request('login', { username: 'Owner', code: accessCode })).response.status).toBe(429);
    await db.prepare('DELETE FROM login_limits').run();
  });

  it('imports, studies, resumes across devices, protects private content and preserves history on reset', async () => {
    const owner = new Browser();
    const guest = new Browser();
    const otherDevice = new Browser();
    expect(await owner.login('Owner')).toBe('Owner');
    expect(await otherDevice.login('oWnEr')).toBe('Owner');
    await guest.login('Guest');

    const { id: first } = await owner.import(jmm(40));
    expect(await owner.cards(first)).toHaveLength(40);
    const duplicate = await owner.import(jmm(40));
    expect(duplicate.id).toBe(first);
    expect(duplicate.preview.rows.every(row => row.kind === 'duplicate')).toBe(true);
    const { id: second } = await owner.import(concurrency);
    expect((await guest.home()).decks).toHaveLength(0);
    expect((await guest.request('cards?deck=' + first)).response.status).toBe(404);

    const initial = await owner.ok<Session>('study/start', { decks: [first, second], settings: { ...defaults, timer: true }, version: 0 });
    expect(initial.remaining).toBe(41);
    expect(initial.card?.translations[initial.card.primary_language]?.question).toBe('Question 1');
    expect(await otherDevice.study()).toEqual(initial);
    const revealed = await otherDevice.action(initial, 'show');
    expect(revealed.deadline).toBeNull();
    expect(revealed.revealed).toBe(true);
    const request = { id: revealed.id, version: revealed.version, action: 'learn' };
    const race = await Promise.all([owner.request<Session>('study/action', request), otherDevice.request<Session>('study/action', request)]);
    expect(race.map(item => item.response.status).sort()).toEqual([200, 409]);
    let active = await owner.study();
    expect(active.card?.translations[active.card.primary_language]?.question).toBe('Question 2');
    expect(active.remaining).toBe(40);
    const previous = await owner.action(active, 'previous');
    expect(previous.card?.translations[previous.card.primary_language]?.question).toBe('Question 1');
    expect((await owner.cards(first))[0]).toMatchObject({ status: 'LEARNED', times_shown: 1, times_learned: 1 });
    active = await owner.action(previous, 'next');
    expect(active.card?.translations[active.card.primary_language]?.question).toBe('Question 2');
    const paused = await owner.action(active, 'pause');
    expect(paused.paused).toBe(true);
    active = await otherDevice.action(paused, 'resume');
    expect(active.deadline).toBeGreaterThan(Date.now());
    active = await owner.action(active, 'repeat');
    expect(active.card?.translations[active.card.primary_language]?.question).toBe('Question 2');
    expect(active.repeat).toBe(true);
    active = await owner.action(active, 'next');
    expect(active.card?.translations[active.card.primary_language]?.question).toBe('Question 3');

    await owner.import(jmm(55));
    const original = (await owner.cards(first))[0];
    expect(original).toMatchObject({ status: 'LEARNED', times_shown: 1, times_learned: 1 });
    expect(await owner.cards(first)).toHaveLength(55);
    const unresolvedSource = authored('## question 1\n\nChanged answer');
    const unresolved = await owner.ok<Preview>('import/preview', { source: unresolvedSource, target: first });
    const unresolvedApply = await owner.request('import/apply', {
      source: unresolvedSource, target: first, filename: 'fixture', visibility: 'PRIVATE',
      previewId: first, revision: unresolved.deck?.revision,
    });
    expect(unresolvedApply.response.status).toBe(400);
    expect((await owner.cards(first))[0].translations.en.answer).toBe(original.translations.en.answer);
    const conflict = await owner.import('## question 1\n\nChanged answer', first, { '0:en': 'update' });
    expect(conflict.preview.rows[0].kind).toBe('conflict');
    expect((await owner.cards(first))[0]).toMatchObject({ id: original.id, translations: {en: {answer: 'Changed answer'}}, times_learned: 1 });
    const header = { id: first, title: 'Java Memory Model', description: '', visibility: 'SHARED' };
    await owner.ok('deck', header);
    expect((await guest.home()).decks.map(deck => deck.id)).toEqual([first]);
    expect((await guest.cards(first))[0].status).toBe('UNLEARNED');
    expect((await guest.request('card', { deck: first, method: 'delete', id: original.id })).response.status).toBe(404);
    expect((await guest.request('deck', header)).response.status).toBe(404);
    const guestSession = await guest.ok<Session>('study/start', { decks: [first], settings: defaults, version: 0 });
    await guest.action(guestSession, 'learn');
    await owner.ok('deck', { ...header, visibility: 'PRIVATE' });
    expect(await guest.study()).toMatchObject({ status: 'COMPLETE', card: null, remainingInCycle: 0 });
    expect((await guest.request('cards?deck=' + first)).response.status).toBe(404);
    const backup = await guest.request<{ decks: Deck[]; cards: unknown[]; history: { kind: string }[] }>('export');
    expect(backup.response.headers.get('content-disposition')).toContain('flashcards-backup.json');
    expect(backup.data.decks).toEqual([]);
    expect(backup.data.cards).toEqual([]);
    expect(backup.data.history.map(item => item.kind)).toContain('LEARNED');

    await owner.ok('reset', { deck: first, card: original.id });
    expect((await owner.study()).status).toBe('INVALIDATED');
    expect((await owner.cards(first))[0]).toMatchObject({ status: 'UNLEARNED', times_shown: 1, times_learned: 1 });

    const now = Date.now();
    const mockClock = vi.spyOn(Date, 'now').mockReturnValue(now);
    try {
      const current = await owner.study();
      let single = await owner.ok<Session>('study/start', { decks: [second], settings: { ...defaults, timer: true, seconds: 1 }, version: current.version });
      expect(single.card?.translations[single.card.primary_language]?.question).toBe('Locks');
      mockClock.mockReturnValue(now + 1000);
      single = await owner.action(single, 'timeout');
      expect((await owner.cards(second))[0]).toMatchObject({ status: 'UNLEARNED', times_failed: 1, times_shown: 1 });
      expect((await owner.action(single, 'learn')).status).toBe('COMPLETE');
      await owner.ok('reset', { deck: second });
      expect((await owner.cards(second))[0]).toMatchObject({ status: 'UNLEARNED', times_failed: 1, times_shown: 1, times_learned: 1 });
    } finally { mockClock.mockRestore(); }

    await owner.ok('logout', {});
    expect((await owner.request('home')).response.status).toBe(401);
    expect((await otherDevice.home()).username).toBe('Owner');
  }, 15_000);

  it('uses Markdown deck defaults and allows metadata overrides on a duplicate import', async () => {
    const browser = new Browser();
    await browser.login('Import metadata');
    const source = authored('---\ntitle: File title\ndescription: File description\nvisibility: SHARED\n---\n## Question\nAnswer');
    const preview = await browser.ok<Preview>('import/preview', { source, target: 'new' });
    expect(preview.metadata.visibility).toBe('SHARED');
    const { id } = await browser.ok<{ id: string }>('import/apply', {
      source, target: 'new', filename: 'file', previewId: null, revision: null,
    });
    expect((await browser.home()).decks.find(deck => deck.id === id)).toMatchObject({
      title: 'File title', description: 'File description', visibility: 'SHARED',
    });
    const again = await browser.ok<Preview>('import/preview', { source, target: id });
    await browser.ok('import/apply', {
      source, target: id, filename: 'file', previewId: id, revision: again.deck?.revision,
      title: 'Custom title', description: '', visibility: 'PRIVATE',
    });
    expect((await browser.home()).decks.find(deck => deck.id === id)).toMatchObject({
      title: 'Custom title', description: '', visibility: 'PRIVATE', total: 1,
    });
  });

  it('supports manual deck and card management without changing card identity', async () => {
    const browser = new Browser();
    await browser.login('Editor');
    const { id: deck } = await browser.ok<{ id: string }>('deck', { title: 'Manual', description: 'Created by hand', visibility: 'PRIVATE' });
    await browser.ok('card', { deck, method: 'save', question: 'First', answer: 'One' });
    await browser.ok('card', { deck, method: 'save', question: 'Second', answer: 'Two' });
    const [first, second] = await browser.cards(deck);
    await browser.ok('card', { deck, method: 'down', id: first.id });
    expect((await browser.cards(deck)).map(card => card.id)).toEqual([second.id, first.id]);
    const session = await browser.ok<Session>('study/start', { decks: [deck], settings: defaults, version: 0 });
    await browser.action(session, 'learn');
    await browser.ok('card', { deck, method: 'save', id: second.id, translations: {en: {question: 'Edited'}}, answer: 'Two edited' });
    expect((await browser.cards(deck))[0]).toMatchObject({ id: second.id, translations: {en: {question: 'Edited'}}, status: 'LEARNED', times_learned: 1 });
    await browser.ok('card', { deck, method: 'delete', id: first.id });
    expect(await browser.cards(deck)).toHaveLength(1);
    expect(await browser.study()).toMatchObject({ status: 'COMPLETE', card: null, remainingInCycle: 0 });
    await browser.ok('deck/delete', { deck });
    expect((await browser.home()).decks).toEqual([]);
  });

  it('adds storage without rewriting old cards or progress and requires restarting pre-v3 sessions', async () => {
    const browser = new Browser();
    await browser.login('Migrated');
    expect((await browser.cards('old-deck'))[0]).toMatchObject({
      id: 'old-card', translations: { bg: { question: 'Въпрос?', answer: 'Отговор.' } }, times_shown: 1,
      interview_priority: null, difficulty: null, metadata: null,
    });
    expect(await browser.study()).toMatchObject({
      id: 'old-session', version: 7, status: 'INVALIDATED', card: null,
    });
  });

  it('preserves IDs and progress while adding translations through keyed imports', async () => {
    const browser = new Browser(); await browser.login('Keyed imports');
    const source = structured('## card: lock\n' + bg);
    const {id} = await browser.import(source);
    const [card] = await browser.cards(id);
    const session = await browser.ok<Session>('study/start',{decks:[id],settings:defaults,version:0});
    await browser.action(session,'learn');
    await browser.import(structured('## card: lock\n'+bg+'\n'+en),id);
    expect((await browser.cards(id))[0]).toMatchObject({id:card.id,times_learned:1,translations:{en:{answer:'It restricts access.'}}});
  });

  it('imports the canonical template, skips exact reimports and applies rating-only changes to the same card', async () => {
    const browser = new Browser();
    await browser.login('Canonical deck');
    const source = readFileSync(new URL('./fixtures/markdown-v5-template.md', import.meta.url), 'utf8');
    const { id } = await browser.import(source);
    const cards = await browser.cards(id);
    expect(cards).toHaveLength(4);
    const [first] = cards;
    expect(first).toMatchObject({ import_key: 'volatile-atomicity', interview_priority: null, difficulty: 3 });
    const repeated = await browser.import(source);
    expect(repeated.preview.rows.map(row => row.kind)).toEqual(Array(7).fill('duplicate'));
    expect(await browser.cards(id)).toEqual(cards);
    const revised = await browser.import(source.replace('### difficulty: 3', '### difficulty: 4'));
    expect(revised.preview.rows.filter(row => row.kind === 'metadata')).toHaveLength(1);
    expect((await browser.cards(id))[0]).toMatchObject({ id: first.id, difficulty: 4 });
    const backup = await browser.ok<{ cards: Card[] }>('export');
    expect(backup.cards.find(card => card.id === first.id)).toMatchObject({ difficulty: 4, interviewPriority: null });
  });

  it('preserves the timer, revealed content, open section and preference across language switches and devices', async () => {
    const browser = new Browser();
    const other = new Browser();
    const guest = new Browser();
    await browser.login('Bilingual study');
    await other.login('Bilingual study');
    await guest.login('Bilingual guest');
    const { id: deck } = await browser.import(structured('## card: lock\n' + bg + '\n' + en + '\n---\n## card: bg-only\n' +
      '### bg\n#### question\nСамо български?\n#### answer\nДа.'));
    const cards = await browser.cards(deck);
    expect(cards).toHaveLength(2);
    expect(Object.keys(cards[0].translations)).toEqual(['bg', 'en']);
    let session = await browser.ok<Session>('study/start', { decks: [deck], settings: { ...defaults, language: 'bg' }, version: 0 });
    const deadline = session.deadline;
    session = await browser.action(session, 'language', { language: 'en' });
    expect(session).toMatchObject({ card: { id: cards[0].id }, language: 'en', deadline, revealed: false });
    expect((await browser.request('study/action', { id: session.id, version: session.version, action: 'explanation', section: 'simple' })).response.status).toBe(400);
    session = await browser.action(session, 'show');
    expect(session).toMatchObject({ revealed: true, deadline: null });
    session = await browser.action(session, 'language', { language: 'bg' });
    expect(session).toMatchObject({ revealed: true, deadline: null, language: 'bg' });
    expect((await other.home()).settings.language).toBe('bg');
    expect(await other.study()).toEqual(session);
    session = await other.action(session, 'language', { language: 'en' });
    expect((await browser.cards(deck))[0]).toMatchObject({ times_shown: 1, times_failed: 0 });
    session = await other.action(session, 'learn');
    expect(selectTranslation(session.card!.translations, session.language, session.card!.primaryLanguage)).toMatchObject({ language: 'bg', fallback: true });
    await browser.ok('reset', { deck, card: cards[0].id });
    expect((await browser.cards(deck))[0]).toMatchObject({ status: 'UNLEARNED', times_learned: 1 });
    await browser.ok('deck', { id: deck, title: 'Bilingual', visibility: 'SHARED' });
    const edit = { deck, id: cards[0].id, method: 'save', translations: { en: { question: 'Updated?', answer: 'Yes' } } };
    expect((await guest.request('card', edit)).response.status).toBe(404);
    await browser.ok('card', edit);
    expect((await browser.cards(deck))[0]).toMatchObject({ translations: { en: { question: 'Updated?' } } });
  });
});

it('round-trips v5 through preview, D1, study, editing, export and guarded recreation', async () => {
  const owner = new Browser();
  const guest = new Browser();
  await owner.login('V3 owner'); await guest.login('V3 guest');
  const { id, preview } = await owner.import(v5Fixture);
  expect(preview.version).toBe(5);
  expect(preview.rows.some(row => row.kind === 'invalid')).toBe(false);
  const cards = await owner.cards(id);
  expect(cards).toHaveLength(2);
  expect(cards[0].metadata).toMatchObject({ cardType: 'coding_task', occurrenceCount: 1 });
  expect(cards[0].metadata?.provenance.sources).toHaveLength(3);
  expect(cards[0].translations.bg?.questionDetails).toContain('int count = 0;');
  expect((await owner.import(v5Fixture)).preview.rows.every(row => row.kind === 'duplicate')).toBe(true);
  let session = await owner.ok<Session>('study/start', { decks: [id], settings: { ...defaults, timer: false }, version: 0 });
  expect(session.card?.metadata).toEqual(cards[0].metadata);
  session = await owner.action(session, 'repeat');
  expect(session.card?.id).toBe(cards[0].id); expect(session.repeat).toBe(true);
  session = await owner.action(session, 'show'); expect(session.revealed).toBe(true);
  session = await owner.action(session, 'show'); expect(session.revealed).toBe(false);
  session = await owner.action(session, 'next'); expect(session.card?.id).toBe(cards[1].id);
  session = await owner.action(session, 'previous'); expect(session.repeat).toBe(true);
  session = await owner.action(session, 'next');
  session = await owner.action(session, 'next'); expect(session.card?.id).toBe(cards[0].id);
  session = await owner.action(session, 'previous'); expect(session.card?.id).toBe(cards[1].id);
  session = await owner.action(session, 'repeat'); expect(session.repeat).toBe(true);
  session = await owner.action(session, 'next');
  session = await owner.action(session, 'repeat'); expect(session.repeat).toBe(false);
  session = await owner.action(session, 'next'); expect(session.card?.id).toBe(cards[1].id);
  session = await owner.action(session, 'repeat');
  session = await owner.action(session, 'next'); expect(session.status).toBe('COMPLETE');
  await owner.ok('card', { deck: id, id: cards[0].id, method: 'save', translations: cards[0].translations });
  const backup = await owner.ok<{ cards: Card[] }>('export');
  expect(backup.cards.find(card => card.id === cards[0].id)?.metadata).toMatchObject({cardType:'task', provenance:cards[0].metadata!.provenance});
  const invalid = v5Fixture.replace('### cardType: task', '### priority: -1');
  const badPreview = await owner.ok<Preview>('import/preview', { source: invalid, target: id });
  expect(badPreview.rows[0].message).toContain('priority');
  expect((await owner.request('import/apply', { source: invalid, target: id, filename: 'invalid', visibility: 'PRIVATE', previewId: id, revision: badPreview.deck?.revision })).response.status).toBe(400);
  const replacement = await owner.ok<Preview>('import/preview', { source: v5Fixture, target: id, replace: true });
  expect(replacement.impact).toMatchObject({ cards: 2, progressRecords: 2 });
  const request = { source: v5Fixture, target: id, replace: true, filename: 'replacement', visibility: 'PRIVATE', previewId: id, revision: replacement.deck?.revision };
  expect((await owner.request('import/apply', request)).response.status).toBe(400);
  expect((await guest.request('import/apply', { ...request, confirmReplacement: id })).response.status).toBe(404);
  expect((await owner.cards(id)).map(card => card.id)).toEqual(cards.map(card => card.id));
  await owner.ok('import/apply', { ...request, confirmReplacement: id });
  const recreated = await owner.cards(id);
  expect(recreated).toHaveLength(2);
  expect(recreated[0].id).not.toBe(cards[0].id);
  expect(recreated[0].metadata).toEqual(cards[0].metadata);
  expect(recreated.every(card => card.times_shown === 0)).toBe(true);
  expect((await owner.request('import/apply', { ...request, confirmReplacement: id })).response.status).toBe(409);
  expect((await owner.home()).username).toBe('V3 owner');
});

it('recreates legacy cards atomically, reports shared progress loss and preserves unrelated data and authentication', async () => {
  const owner = new Browser(); const guest = new Browser();
  await owner.login('Recreation owner'); await guest.login('Recreation guest');
  const { id } = await owner.import(jmm(2));
  const { id: unrelated } = await owner.import(concurrency);
  const untouched = await owner.cards(unrelated);
  await owner.ok('deck', { id, title: 'Legacy target', visibility: 'SHARED' });
  const ownerSession = await owner.ok<Session>('study/start', { decks: [id], settings: defaults, version: 0 });
  const guestSession = await guest.ok<Session>('study/start', { decks: [id], settings: defaults, version: 0 });
  await db.prepare('UPDATE cards SET metadata = NULL WHERE deck_id = ?').bind(id).run();
  const before = await owner.cards(id);
  expect((await owner.request('import/preview', { source: v5Fixture.replace('formatVersion: 5', 'formatVersion: 3'), target: id })).response.status).toBe(400);
  const report = await owner.ok<{ decks: { id: string; cards: number; progressRecords: number; activeSessions: number }[] }>('replacement-report');
  expect(report.decks.find(deck => deck.id === id)).toMatchObject({ cards: 2, progressRecords: 2, activeSessions: 2 });
  expect((await guest.ok<{ decks: unknown[] }>('replacement-report')).decks).toEqual([]);
  await owner.ok('deck', { id, title: 'Legacy target', visibility: 'SHARED', supportedLanguages: ['en', 'bg'] });
  const preview = await owner.ok<Preview>('import/preview', { source: v5Fixture, target: id, replace: true });
  const request = { source: v5Fixture, target: id, replace: true, confirmReplacement: id, filename: 'v3', visibility: 'SHARED', previewId: id, revision: preview.deck?.revision };
  // Force an insert failure after deletion to prove the whole D1 batch rolls back.
  await db.prepare(`CREATE TRIGGER fail_recreation BEFORE INSERT ON cards WHEN NEW.deck_id = '${id}' BEGIN SELECT RAISE(ABORT, 'deliberate test failure'); END`).run();
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    expect((await owner.request('import/apply', request)).response.status).toBe(500);
    expect(await owner.cards(id)).toEqual(before);
    expect((await owner.study()).version).toBe(ownerSession.version);
    expect((await guest.study()).version).toBe(guestSession.version);
  } finally {
    log.mockRestore();
    await db.prepare('DROP TRIGGER fail_recreation').run();
  }
  await owner.ok('import/apply', request);
  expect((await owner.study()).status).toBe('ACTIVE');
  expect((await guest.study()).status).toBe('ACTIVE');
  expect((await owner.cards(id)).every(card => card.metadata)).toBe(true);
  expect((await owner.cards(id)).reduce((total, card) => total + card.times_shown, 0)).toBe(1);
  expect(await owner.cards(unrelated)).toEqual(untouched);
  expect((await owner.home()).username).toBe('Recreation owner');
  expect((await guest.home()).username).toBe('Recreation guest');
  const impact = await owner.ok<Preview>('import/preview', { source: v5Fixture, target: id });
  expect(impact.impact).toMatchObject({ cards: 2, progressRecords: 2, activeSessions: 2, retainedHistoricalEvents: 4 });
});

it('imports a large v5 deck with optional fields omitted', async () => {
  const browser = new Browser();
  await browser.login('Large optional fields');
  const source = '---\nformatVersion: 5\ntitle: Large deck\n---\n' + Array.from({ length: 236 }, (_, i) => `
## card: large-${i}
### cardType: question
### topics\n- Java
### provenance
type: generated
### bg
#### question
Question ${i}
#### answer
${'Answer content. '.repeat(180)}
`).join('\n---\n');
  expect(source.length).toBeGreaterThan(500_000);
  const { id } = await browser.import(source);
  const cards = await browser.cards(id);
  expect(cards).toHaveLength(236);
  expect(cards.every(card => card.difficulty === null && card.interview_priority === null)).toBe(true);
});

it('applies changed answer defaults when resuming without a timer', async () => {
  const browser = new Browser();
  await browser.login('Resume answer defaults');
  const { id } = await browser.import(rows(1, 3));
  let session = await browser.ok<Session>('study/start', { decks: [id], settings: { ...defaults, answersOpen: true }, version: 0 });
  expect(session.revealed).toBe(true);
  session = await browser.action(session, 'pause');
  session = await browser.action(session, 'resume', { answersOpen: false });
  expect(session.revealed).toBe(false);
  session = await browser.action(session, 'next');
  expect(session.revealed).toBe(false);
  session = await browser.action(session, 'previous');
  expect(session.revealed).toBe(false);
  session = await browser.action(session, 'resume', { answersOpen: true });
  expect(session.revealed).toBe(true);
});

it('persists independent ChatGPT overrides and enforces ownership and validation', async () => {
  const owner = new Browser(); await owner.login('Instructions owner');
  const guest = new Browser(); await guest.login('Instructions guest');
  const data = { title: 'Instructions', description: '', visibility: 'SHARED' };
  const first = await owner.ok<{id: string}>('deck', data);
  const second = await owner.ok<{id: string}>('deck', data);
  await owner.ok('deck', { ...data, id: first.id, chatgpt_en: 'Explain with examples' });
  await owner.ok('deck', { ...data, id: first.id, chatgpt_bg: 'Bulgarian instructions' });
  const home = await owner.ok<Home>('home');
  expect(home.decks.find(d => d.id === first.id)).toMatchObject({ chatgpt_default: 'universal', chatgpt_en: 'Explain with examples', chatgpt_bg: 'Bulgarian instructions' });
  expect(home.decks.find(d => d.id === second.id)?.chatgpt_en).toBeNull();
  expect((await guest.request('deck', { ...data, id: first.id, chatgpt_en: 'Forbidden' })).response.status).toBe(404);
  for (const value of ['', 42, 'x'.repeat(10001)]) expect((await owner.request('deck', { ...data, id: first.id, chatgpt_en: value })).response.status).toBe(400);
  await owner.ok('deck', { ...data, id: first.id, chatgpt_en: null });
  const fresh = new Browser(); await fresh.login('Instructions owner');
  expect((await fresh.ok<Home>('home')).decks.find(d => d.id === first.id)).toMatchObject({ chatgpt_en: null, chatgpt_bg: 'Bulgarian instructions' });
  expect((await db.prepare("SELECT chatgpt_default FROM decks WHERE id = 'old-deck'").first<{chatgpt_default: string}>())?.chatgpt_default).toBe('legacy');
});


describe('universal deck languages with real D1', () => {
  it('validates creation, adds languages and translations, and explicitly changes original without losing content or progress', async () => {
    const token = await apiToken('language-owner');
    let serial = 0;
    const post = (route: string, body: object) => apiRequest(token, route, 'POST', body, { 'Idempotency-Key': 'language-' + serial++ });
    expect((await post('decks', { title: 'Bad', primaryLanguage: 'bg', supportedLanguages: ['en'] })).status).toBe(400);
    const created = await apiData<{ id: string; primaryLanguage: string; supportedLanguages: string[] }>(await post('decks', { title: 'Languages' }));
    expect(created).toMatchObject({ primaryLanguage: 'en', supportedLanguages: ['en'] });
    const route = 'decks/' + created.id;
    const patch = async (body: object) => {
      const deck = await apiData<{ revision: number }>(await apiRequest(token, route));
      return apiRequest(token, route, 'PATCH', body, { 'If-Match': '"' + deck.revision + '"' });
    };
    expect((await patch({ supportedLanguages: ['en', 'bg', 'de', 'pt-BR'] })).status).toBe(200);
    const en = { question: 'Original?', answer: 'Original answer.' };
    const bg = { question: 'Prevod?', answer: 'Otgovor.' };
    const card = await apiData(await post(route + '/cards', { translations: { en } }));
    expect(card.translations).toEqual({ en });
    expect((await post(route + '/cards', { translations: { de: { question: 'Missing original?', answer: 'Yes' } } })).status).toBe(400);
    expect((await post(route + '/cards', { translations: { en, fr: en } })).status).toBe(400);
    const later = await apiRequest(token, route + '/cards/' + card.id, 'PATCH', { translations: { bg } }, { 'If-Match': '"' + card.revision + '"' });
    expect(later.status).toBe(200);
    expect((await apiData(later)).translations).toEqual({ en, bg });
    expect((await patch({ supportedLanguages: ['en', 'de'] })).status).toBe(400);
    expect((await patch({ primaryLanguage: 'de', confirmPrimaryLanguageChange: true })).status).toBe(400);
    expect((await patch({ primaryLanguage: 'bg' })).status).toBe(400);
    await db.prepare('INSERT INTO card_progress(user_id, card_id, times_shown, times_learned) VALUES (?, ?, 7, 2)').bind('language-owner', card.id).run();
    expect((await patch({ primaryLanguage: 'bg', confirmPrimaryLanguageChange: true })).status).toBe(200);
    const saved = await db.prepare('SELECT primary_language, translations FROM cards WHERE id = ?').bind(card.id).first<{ primary_language: string; translations: string; question: string }>();
    expect(saved).toMatchObject({ primary_language: 'bg' });
    expect(JSON.parse(saved!.translations)).toEqual({ en, bg });
    expect(await db.prepare('SELECT times_shown, times_learned FROM card_progress WHERE card_id = ?').bind(card.id).first()).toEqual({ times_shown: 7, times_learned: 2 });
  });

  it('studies mixed originals with session-only union, persistent preference and unchanged repeat/progress on language actions', async () => {
    const browser = new Browser();
    await browser.login('Mixed languages');
    const make = async (title: string, primaryLanguage: string, supportedLanguages: string[], translations: Card['translations']) => {
      const { id } = await browser.ok<{ id: string }>('deck', { title, visibility: 'PRIVATE', primaryLanguage, supportedLanguages });
      await browser.ok('card', { deck: id, method: 'save', translations });
      return id;
    };
    const a = await make('A', 'en', ['en', 'bg'], { en: { question: 'English?', answer: 'English.' } });
    const b = await make('B', 'bg', ['bg', 'de'], { bg: { question: 'Bulgarian?', answer: 'Bulgarian.' }, de: { question: 'Deutsch?', answer: 'Deutsch.' } });
    const c = await make('C', 'fr', ['fr'], { fr: { question: 'Francais?', answer: 'Francais.' } });
    let session = await browser.ok<Session>('study/start', { decks: [a, b], settings: { ...defaults, language: 'de' }, version: 0 });
    expect(session.availableLanguages).toEqual(['bg', 'de', 'en']);
    expect(session.language).toBe('de');
    expect(selectTranslation(session.card!.translations, session.language, session.card!.primaryLanguage).language).toBe('en');
    const before = await browser.cards(a);
    session = await browser.action(session, 'repeat');
    const cycles = (await db.prepare('SELECT session_state FROM study_sessions WHERE id = ?').bind(session.id).first<{ session_state: string }>())!;
    session = await browser.action(session, 'language', { language: 'bg' });
    expect(selectTranslation(session.card!.translations, session.language, session.card!.primaryLanguage).language).toBe('en');
    session = await browser.action(session, 'language', { language: 'de' });
    expect((await browser.cards(a))).toEqual(before);
    const after = (await db.prepare('SELECT session_state FROM study_sessions WHERE id = ?').bind(session.id).first<{ session_state: string }>())!;
    expect(JSON.parse(after.session_state).cycles).toEqual(JSON.parse(cycles.session_state).cycles);
    expect((await browser.request('study/action', { id: session.id, version: session.version, action: 'language', language: 'fr' })).response.status).toBe(400);
    session = await browser.action(session, 'next');
    expect(session.card!.deck_id).toBe(b);
    expect(selectTranslation(session.card!.translations, session.language, session.card!.primaryLanguage).language).toBe('de');
    session = await browser.action(session, 'previous');
    expect(session.card!.deck_id).toBe(a);
    expect(session.language).toBe('de');
    expect(session.repeat).toBe(true);
    session = await browser.action(session, 'next');
    session = await browser.action(session, 'learn');
    expect(session.card!.deck_id).toBe(a);
    expect(session.language).toBe('de');
    const progress = await browser.cards(a);
    session = await browser.ok<Session>('study/start', { decks: [c], settings: { ...defaults, language: 'de' }, version: session.version });
    expect(session.availableLanguages).toEqual(['fr']);
    expect(session.language).toBe('fr');
    expect(await browser.cards(a)).toEqual(progress);
    expect((await browser.home()).settings.language).toBe('fr');
  });

  it('imports arbitrary BCP 47 translations with declared original and preserves them on reimport', async () => {
    const browser = new Browser(); await browser.login('Universal importer');
    const source = '---\nformatVersion: 5\ndeckId: regional\nprimaryLanguage: de\nsupportedLanguages: [de, pt-BR]\n---\n## card: regional\n### cardType: question\n### topics\n- Regional\n### provenance\ntype: generated\nsources: []\n### de\n#### question\nFrage?\n#### answer\nAntwort.\n### pt-BR\n#### question\nPergunta?\n#### answer\nResposta.';
    const { id } = await browser.import(source);
    expect((await browser.home()).decks.find(deck => deck.id === id)).toMatchObject({ primaryLanguage: 'de', supportedLanguages: ['de', 'pt-BR'] });
    const cards = await browser.cards(id);
    expect(cards[0].primary_language).toBe('de');
    expect(Object.keys(cards[0].translations)).toEqual(['de', 'pt-BR']);
    await browser.import(source);
    expect(await browser.cards(id)).toEqual(cards);
  });
});


it('migrates mixed and Bulgarian originals without guessing English, deleting translations or resetting progress', async () => {
  const rows = await db.prepare("SELECT id, primaryLanguage, supportedLanguages FROM decks WHERE id IN ('old-deck', 'migration-mixed', 'migration-empty') ORDER BY id").all<{ id: string; primaryLanguage: string | null; supportedLanguages: string }>();
  expect(rows.results.find(row => row.id === 'old-deck')!.primaryLanguage).toBe('bg');
  expect(rows.results.find(row => row.id === 'migration-mixed')!.primaryLanguage).toBeNull();
  expect(JSON.parse(rows.results.find(row => row.id === 'migration-mixed')!.supportedLanguages).sort()).toEqual(['bg', 'de', 'en']);
  expect(rows.results.find(row => row.id === 'migration-empty')!.primaryLanguage).toBe('en');
  const cards = await db.prepare("SELECT primary_language, translations FROM cards WHERE deck_id = 'migration-mixed'").all<{ primary_language: string; translations: string }>();
  expect(cards.results).toHaveLength(2);
  for (const card of cards.results) expect(JSON.parse(card.translations)).toEqual({ [card.primary_language]: { question: card.primary_language, answer: 'Answer' }, de: { question: 'DE ' + card.primary_language, answer: 'Antwort' } });
  expect(await db.prepare("SELECT times_shown FROM card_progress WHERE card_id = 'migration-bg'").first()).toEqual({ times_shown: 9 });
});


it('deletes a studied card as collaborator but denies shared viewers and revoked collaborators', async () => {
  const owner = new Browser(), editor = new Browser(), viewer = new Browser();
  await owner.login('study-delete-owner'); await editor.login('study-delete-editor'); await viewer.login('study-delete-viewer');
  const { id: deck } = await owner.ok<{ id: string }>('deck', { title: 'Study deletion', visibility: 'SHARED', primaryLanguage: 'en', supportedLanguages: ['en', 'bg'] });
  await owner.ok('card', { deck, method: 'save', translations: { en: { question: 'Delete me?', answer: 'Yes' }, bg: { question: 'Изтрий ме?', answer: 'Да' } } });
  const [card] = await owner.cards(deck);
  const collaborators = await owner.ok<{ id: string }[]>('collaborators', { deck, method: 'add', username: 'study-delete-editor' });
  for (const browser of [owner, editor, viewer]) await browser.ok('study/start', { decks: [deck], settings: defaults, version: 0 });
  expect((await viewer.home()).decks.find(item => item.id === deck)?.permissions.canEdit).toBe(false);
  expect((await viewer.request('card', { deck, id: card.id, method: 'delete' })).response.status).toBe(404);
  await owner.ok('collaborators', { deck, method: 'remove', userId: collaborators[0].id });
  expect((await editor.request('card', { deck, id: card.id, method: 'delete' })).response.status).toBe(404);
  expect(await owner.cards(deck)).toHaveLength(1);
  await owner.ok('collaborators', { deck, method: 'add', username: 'study-delete-editor' });
  await editor.ok('card', { deck, id: card.id, method: 'delete' });
  expect(await owner.cards(deck)).toHaveLength(0);
  for (const browser of [owner, editor, viewer]) expect((await browser.study()).status).toBe('COMPLETE');
});

it('continues all affected sessions after deletion, preserving history, repeat and progress without skipping replacement questions', async () => {
  const owner = new Browser(), viewer = new Browser();
  await owner.login('delete-continue-owner'); await viewer.login('delete-continue-viewer');
  const { id: deck } = await owner.ok<{ id: string }>('deck', { title: 'Continuous study', visibility: 'SHARED', primaryLanguage: 'en', supportedLanguages: ['en'] });
  for (const question of ['First?', 'Second?', 'Third?']) await owner.ok('card', { deck, method: 'save', question, answer: 'Answer' });
  const [first, second, third] = await owner.cards(deck);
  let session = await owner.ok<Session>('study/start', { decks: [deck], settings: defaults, version: 0 });
  const sessionId = session.id;
  const stale = await viewer.ok<Session>('study/start', { decks: [deck], settings: defaults, version: 0 });
  session = await owner.action(session, 'next');
  session = await owner.action(session, 'repeat');
  session = await owner.action(session, 'show');
  session = await owner.action(session, 'previous');
  await owner.ok('card', { deck, id: first.id, method: 'delete' });
  session = await owner.study();
  expect(session).toMatchObject({ id: sessionId, status: 'ACTIVE', card: { id: second.id }, repeat: true, revealed: true, hasPrevious: false, remaining: 2 });
  const navigation = { id: stale.id, version: stale.version, action: 'next' };
  const replaced = await viewer.request<Session>('study/action', navigation);
  expect(replaced.response.status).toBe(200);
  expect(replaced.data.card?.id).toBe(second.id);
  // Reconciliation consumes no replacement question; replaying the old version fails.
  expect((await viewer.request('study/action', navigation)).response.status).toBe(409);
  const refreshed = await viewer.study();
  expect(refreshed).toMatchObject({ id: stale.id, status: 'ACTIVE', card: { id: second.id }, hasPrevious: false });
  // Competing reads must present the next pending question only once per user.
  const otherTab = new Browser(); otherTab.cookie = owner.cookie;
  const beforeCount = (await owner.cards(deck)).find(card => card.id === third.id)!.times_shown;
  await owner.ok('card', { deck, id: second.id, method: 'delete' });
  const results = await Promise.all([owner.study(), otherTab.study()]);
  for (const result of results) expect(result).toMatchObject({ id: sessionId, status: 'ACTIVE', card: { id: third.id }, repeat: false, hasPrevious: false, remaining: 1 });
  expect((await owner.cards(deck))[0].times_shown).toBe(beforeCount + 1);
  expect(await otherTab.study()).toEqual(results[0]);
  await owner.ok('card', { deck, id: third.id, method: 'delete' });
  expect(await owner.study()).toMatchObject({ id: sessionId, status: 'COMPLETE', card: null });
  expect(await db.prepare('SELECT count(*) n FROM card_search WHERE card_id IN (?, ?, ?)').bind(first.id, second.id, third.id).first<number>('n')).toBe(0);
});

it('enforces collaborator permissions through browser and scoped API tokens without resetting progress', async () => {
  const owner = new Browser(), editor = new Browser(), outsider = new Browser();
  await owner.login('collab-owner'); await editor.login('collab-editor'); await outsider.login('collab-other');
  const { id } = await owner.import('## Collaborator question\n\nOriginal answer');
  const deck = () => owner.home().then(home => home.decks.find(deck => deck.id === id)!);
  const [card] = await owner.cards(id);
  const ownerId = (await deck()).owner_id;
  expect((await outsider.request('collaborators', { deck: id, method: 'add', username: 'collab-other' })).response.status).toBe(404);
  expect((await owner.request('collaborators', { deck: id, method: 'add', username: 'missing-collaborator' })).response.status).toBe(404);
  expect((await owner.request('collaborators', { deck: id, method: 'add', username: 'collab-owner' })).response.status).toBe(400);
  const added = await owner.ok<{id: string; username: string}[]>('collaborators', { deck: id, method: 'add', username: 'COLLAB-EDITOR' });
  const editorId = added[0].id;
  expect((await owner.request('collaborators', { deck: id, method: 'add', username: 'collab-editor' })).response.status).toBe(409);
  expect((await editor.home()).decks.find(deck => deck.id === id)?.permissions).toEqual({ canEdit: true, canManageCollaborators: false, canDelete: false });
  for (const method of ['add', 'remove']) expect((await editor.request('collaborators', { deck: id, method, username: 'collab-other', userId: ownerId })).response.status).toBe(403);
  expect((await editor.request('deck/delete', { deck: id })).response.status).toBe(404);
  expect((await editor.request('deck', { ...await deck(), visibility: 'SHARED' })).response.status).toBe(403);
  expect((await editor.request('import/preview', { source: authored('## Replacement\n\nAnswer'), target: id, replace: true })).response.status).toBe(403);
  await db.prepare('INSERT INTO card_progress(user_id, card_id, times_shown) VALUES (?, ?, 7)').bind(editorId, card.id).run();
  await editor.ok('card', { deck: id, id: card.id, method: 'save', translations: { en: { question: card.translations[card.primary_language].question, answer: 'Edited answer', questionDetails: 'Example' } } });
  expect((await editor.cards(id))[0]).toMatchObject({ id: card.id, times_shown: 7, translations: {en: {answer: 'Edited answer'}} });
  await editor.import(authored('## Added by import\n\nImported answer').replace('card: q1','card: added'), id);
  expect((await editor.cards(id)).find(item => item.id === card.id)?.times_shown).toBe(7);
  expect((await editor.ok<{cards: Card[]}>('export')).cards.some(item => item.id === card.id)).toBe(true);
  const token = await apiToken(editorId), readOnly = await apiToken(editorId, 0);
  const route = 'decks/' + id;
  for (const field of ['chatgpt_default', 'chatgpt_en', 'chatgpt_bg']) {
    const value = field === 'chatgpt_default' ? 'legacy' : 'Unauthorized instructions';
    expect((await editor.request('deck', {id, title:'Denied', visibility:'PRIVATE', [field]:value})).response.status).toBe(403);
    const revision = (await deck()).revision;
    expect((await apiRequest(token, route, 'PATCH', {[field]:value}, {'If-Match': '"' + revision + '"'})).status).toBe(403);
  }

  expect((await apiRequest(readOnly, route, 'PATCH', { title: 'Denied' })).status).toBe(403);
  const revision = (await deck()).revision;
  expect((await apiRequest(token, route, 'PATCH', { visibility: 'SHARED' }, { 'If-Match': '"' + revision + '"' })).status).toBe(403);
  expect((await apiRequest(token, route, 'PATCH', { title: 'Collaborative title' }, { 'If-Match': '"' + revision + '"' })).status).toBe(200);
  expect((await apiRequest(token, route, 'PATCH', { title: 'Stale title' }, { 'If-Match': '"' + revision + '"' })).status).toBe(412);
  const [foreign] = await outsider.import('## Foreign question\n\nForeign answer').then(async result => outsider.cards(result.id));
  expect((await editor.request('card', { deck: id, id: foreign.id, method: 'save', question: 'Forged', answer: 'Forged' })).response.status).toBe(404);
  const currentRevision = (await deck()).revision;
  const patches = await Promise.all(['First', 'Second'].map(answer => apiRequest(token, route + '/cards/' + card.id, 'PATCH', { translations: { en: { answer, questionDetails: 'API context' } } }, { 'If-Match': '"' + currentRevision + '"' })));
  expect(patches.map(response => response.status).sort()).toEqual([200, 412]);
  await editor.ok('study/start', { decks: [id], version: 0, settings: { order: 'SEQUENTIAL', timer: false, seconds: 30, language: 'en' } });
  expect((await editor.study()).status).toBe('ACTIVE');
  await owner.ok('collaborators', { deck: id, method: 'remove', userId: editorId });
  expect((await editor.request('card', { deck: id, id: card.id, method: 'delete' })).response.status).toBe(404);
  expect((await apiRequest(token, route)).status).toBe(404);
  expect((await owner.cards(id)).some(item => item.id === card.id)).toBe(true);
  expect(await db.prepare('SELECT times_shown FROM card_progress WHERE user_id = ? AND card_id = ?').bind(editorId, card.id).first('times_shown')).toBe(8);
  expect((await deck()).owner_id).toBe(ownerId);
  await owner.ok('deck/delete', { deck: id });
});



describe('personal API tokens', () => {
  it('creates secrets once, scopes metadata, enforces CSRF and revokes personal and legacy credentials', async () => {
    const owner = new Browser(), other = new Browser();
    await owner.login('token-owner'); await other.login('token-other');
    expect((await new Browser().request('tokens', { name: 'Denied' })).response.status).toBe(401);
    expect((await owner.request('tokens', { name: 'Denied' }, 'https://evil.example')).response.status).toBe(403);
    expect((await owner.request('tokens', { name: 'Denied', user_id: 'token-other' })).response.status).toBe(400);
    const made = await owner.request<{id: string; token: string}>('tokens', { name: 'Integration' });
    expect((await owner.request('tokens', {action:'describe', id:made.data.id, description:'curl tests'})).response.status).toBe(200);
    expect((await other.request('tokens', {action:'describe', id:made.data.id, description:'Denied'})).response.status).toBe(404);
    expect((await owner.request('tokens', {action:'describe', id:made.data.id, description:'x'.repeat(501)})).response.status).toBe(400);
    expect((await owner.request<Array<{description:string}>>('tokens')).data[0].description).toBe('curl tests');
    expect(made.response.status).toBe(201); expect(made.response.headers.get('Cache-Control')).toBe('no-store');
    expect(made.data.token).toMatch(/^fc_[a-f0-9]{64}$/);
    const hash = createHash('sha256').update(made.data.token).digest('hex');
    const stored = await db.prepare('SELECT * FROM api_tokens WHERE id = ?').bind(made.data.id).first<Record<string, unknown>>();
    expect(stored?.token_hash).toBe(hash); expect(stored?.can_write).toBe(0);
    expect(Number(stored?.expires_at) - Number(stored?.created_at)).toBe(90 * 86400000);
    const listed = await owner.request<Array<Record<string, unknown>>>('tokens');
    expect(JSON.stringify(listed.data)).not.toContain(hash); expect(JSON.stringify(listed.data)).not.toContain(made.data.token);
    expect((await other.request<unknown[]>('tokens')).data).toEqual([]);
    expect((await other.request('tokens', {action: 'revoke', id: made.data.id})).response.status).toBe(404);
    expect((await apiRequest(made.data.token, 'tokens', 'POST', {name: 'No'}, {Origin: origin})).status).toBe(401);
    expect((await apiRequest(made.data.token, 'decks')).status).toBe(200);
    expect((await apiRequest(made.data.token, 'decks', 'POST', {title: 'No'}, {'Idempotency-Key': 'deny'})).status).toBe(403);
    for (let i = 0; i < 2; i++) expect((await owner.request('tokens', {action: 'revoke', id: made.data.id})).response.status).toBe(200);
    expect((await apiRequest(made.data.token, 'decks')).status).toBe(401);
    const user = String(stored?.user_id);
    const legacy = await apiToken(user);
    expect((await apiRequest(legacy, 'decks')).status).toBe(200);
    const legacyRow = (await owner.request<Array<{id: string}>>('tokens')).data.find(t => t.id.startsWith('legacy:'))!;
    expect((await owner.request('tokens', {action: 'revoke', id: legacyRow.id})).response.status).toBe(200);
    expect((await apiRequest(legacy, 'decks')).status).toBe(401);
  });
  it('enforces concurrent limits, expiration selections, validation and rate limits', async () => {
    const browser = new Browser(); await browser.login('token-limits');
    for (const days of [30,90,180,365]) {
      const result = await browser.request<{id: string; token: string}>('tokens', {name: 'Write', can_write: true, days});
      expect(result.response.status).toBe(201);
      const row = await db.prepare('SELECT * FROM api_tokens WHERE id = ?').bind(result.data.id).first<Record<string, unknown>>();
      expect(row?.can_write).toBe(1); expect(Number(row?.expires_at)-Number(row?.created_at)).toBe(days*86400000);
      await db.prepare('UPDATE api_tokens SET expires_at = 0 WHERE id = ?').bind(result.data.id).run();
      expect((await apiRequest(result.data.token, 'decks')).status).toBe(401);
    }
    expect((await browser.request('tokens', {name:'Invalid',days:0})).response.status).toBe(400);
    const results = await Promise.all(Array.from({length: 12}, () => browser.request<{token: string}>('tokens', {name:'Concurrent'})));
    expect(results.filter(r => r.response.status === 201)).toHaveLength(10);
    expect(results.filter(r => r.response.status === 409)).toHaveLength(2);
    expect(new Set(results.filter(r => r.response.status === 201).map(r => r.data.token)).size).toBe(10);
    for(let i=0;i<43;i++) await browser.request('tokens', {name:'Limited'});
    expect((await browser.request('tokens', {name:'Limited'})).response.status).toBe(429);
  });
});

it('preserves an operator credential inserted before migration 0010', async () => {
  const token = 'fc_' + 'a'.repeat(64);
  expect((await apiRequest(token, 'decks')).status).toBe(200);
  const row = await db.prepare('SELECT * FROM api_tokens WHERE token_hash = ?').bind(createHash('sha256').update(token).digest('hex')).first<Record<string,unknown>>();
  expect(row?.can_write).toBe(1); expect(row?.expires_at).toBe(4102444800000);
  expect(row?.name).toBeNull(); expect(row?.created_at).toBeNull(); expect(row?.revoked_at).toBeNull();
});


it('returns current deck permissions and filters independently of token scope', async () => {
  const owner = await apiToken('ready-owner');
  const editor = await apiToken('ready-editor', 0);
  const viewer = await apiToken('ready-viewer');
  async function create(title: string, visibility = 'PRIVATE') {
    const response = await apiRequest(owner, 'decks', 'POST', {title, visibility}, {'Idempotency-Key': title});
    expect(response.status).toBe(201);
    const {data} = await response.json() as any;
    expect(data.permissions).toEqual({can_read:true,can_edit:true,can_manage:true});
    return data.id as string;
  }
  const privateId = await create('ready-private');
  const sharedId = await create('ready-shared', 'SHARED');
  await db.prepare('INSERT INTO deck_collaborators(deck_id,user_id,added_at,added_by) VALUES (?,?,0,?)').bind(privateId,'ready-editor','ready-owner').run();
  const list = async (token: string, access?: string) => {
    const response = await apiRequest(token, 'decks' + (access ? '?access=' + access : ''));
    expect(response.status).toBe(200);
    return (await response.json() as any).data as any[];
  };
  const ids = (items: any[]) => items.map(item => item.id);
  expect(ids(await list(editor))).toContain(privateId);
  expect(ids(await list(editor,'all'))).toEqual(ids(await list(editor)));
  expect(await list(editor,'owned')).toEqual([]);
  expect(ids(await list(editor,'editable'))).toEqual([privateId]);
  expect(ids(await list(editor,'shared'))).toEqual(ids(await list(editor)));
  expect((await list(editor)).find(item => item.id === privateId).permissions).toEqual({can_read:true,can_edit:true,can_manage:false});
  expect((await apiRequest(editor,'decks/'+privateId,'PATCH',{title:'Denied'})).status).toBe(403);
  expect((await list(viewer)).find(item => item.id === sharedId).permissions).toEqual({can_read:true,can_edit:false,can_manage:false});
  expect((await apiRequest(viewer,'decks/'+privateId)).status).toBe(404);
  expect((await apiRequest(owner,'decks?access=invalid')).status).toBe(400);
  await db.prepare('DELETE FROM deck_collaborators WHERE deck_id = ?').bind(privateId).run();
  expect(ids(await list(editor))).not.toContain(privateId);
  expect(await list(editor,'editable')).toEqual([]);
});

it('normalizes answerless creation and preserves card identity, progress and PATCH omissions', async () => {
  const token = await apiToken('answerless-owner');
  const created = await apiRequest(token,'decks','POST',{title:'Answerless'}, {'Idempotency-Key':'answerless-deck'});
  const deck = (await created.json() as any).data;
  const route = 'decks/'+deck.id+'/cards';
  for (const [index, answer] of [undefined, '', '   '].entries()) {
    const body = {translations:{en:{question:'Answerless '+index, ...(answer === undefined ? {} : {answer})}}};
    const response = await apiRequest(token,route,'POST',body,{'Idempotency-Key':'answerless-'+index});
    expect(response.status).toBe(201);
    const card = (await response.json() as any).data;
    expect(card.translations.en.answer).toBe('');
    expect((await apiRequest(token,route,'POST',body,{'Idempotency-Key':'answerless-'+index})).headers.get('Idempotency-Replayed')).toBe('true');
    await db.prepare('INSERT INTO card_progress(user_id,card_id,times_shown) VALUES (?,?,7)').bind('answerless-owner',card.id).run();
    let revision = card.revision;
    for (const patch of [{answer:'Filled'}, {question:'Renamed '+index}, {answer:''}, {answer:'Final'}]) {
      const result = await apiRequest(token,route+'/'+card.id,'PATCH',{translations:{en:patch}},{'If-Match':'"'+revision+'"'});
      expect(result.status).toBe(200);
      const next = (await result.json() as any).data;
      expect(next.id).toBe(card.id);
      expect(next.translations.en.answer).toBe('answer' in patch ? patch.answer : 'Filled');
      revision = next.revision;
    }
    expect(await db.prepare('SELECT times_shown FROM card_progress WHERE card_id = ?').bind(card.id).first('times_shown')).toBe(7);
  }
  expect((await apiRequest(token,route,'POST',{translations:{en:{question:' '}}},{'Idempotency-Key':'invalid-question'})).status).toBe(400);
});


it('imports answerless v5 cards and preserves conflicts and browser edits', async () => {
  const browser = new Browser();
  await browser.login('answerless-browser');
  for (const version of [5]) {
    const metadata = '\n### cardType: question\n### topics\n- Java'+''+'\n### provenance\ntype: generated\nsources: []';
    const source = '---\nformatVersion: '+version+'\ndeckId: empty-'+version+'\nprimaryLanguage: en\n---\n## card: empty'+metadata+'\n### en\n#### question\nQuestion '+version;
    const {id} = await browser.import(source);
    const [card] = await browser.cards(id);
    expect(card.translations.en.answer).toBe('');
    const preview = await browser.ok<Preview>('import/preview',{source:source+'\n#### answer\nNew answer',target:id});
    expect(preview.rows.some(row => row.kind === 'conflict')).toBe(true);
    await browser.ok('card',{deck:id,id:card.id,method:'save',translations:{en:{question:'Question '+version,answer:'   '}}});
    expect((await browser.cards(id))[0]).toMatchObject({id:card.id,translations:{en:{answer:''}}});
  }
});


it('retrieves individual deck permissions with current membership, token scopes and unchanged ETags', async () => {
  const owner = await apiToken('retrieve-owner');
  const editor = await apiToken('retrieve-editor');
  const readOnly = await apiToken('retrieve-editor', 0);
  const viewer = await apiToken('retrieve-viewer');
  for (const visibility of ['PRIVATE', 'SHARED']) {
    const created = await apiRequest(owner, 'decks', 'POST', {title:'Secret retrieval '+visibility, visibility}, {'Idempotency-Key':'retrieve-'+visibility});
    expect(created.status).toBe(201);
    const deck = (await created.json() as {data:{id:string;revision:number}}).data;
    const route = 'decks/'+deck.id;
    const etag = '"'+deck.revision+'"';
    await db.prepare('INSERT INTO deck_collaborators(deck_id,user_id,added_at,added_by) VALUES (?,?,0,?)')
      .bind(deck.id,'retrieve-editor','retrieve-owner').run();
    async function expectPermissions(token: string, canEdit: boolean, canManage: boolean) {
      const response = await apiRequest(token,route);
      expect(response.status).toBe(200);
      expect(response.headers.get('ETag')).toBe(etag);
      const body = await response.json() as {data:{permissions:object}};
      expect(body.data.permissions).toEqual({can_read:true,can_edit:canEdit,can_manage:canManage});
    }
    async function expectPrivateDenied(token: string) {
      const denied = await apiRequest(token,route);
      expect(denied.status).toBe(404);
      expect(denied.headers.get('ETag')).toBeNull();
      expect(await denied.json()).toEqual({error:{code:'not_found',message:'Deck not available.'}});
    }
    await expectPermissions(owner,true,true);
    await expectPermissions(editor,true,false);
    await expectPermissions(readOnly,true,false);
    expect((await apiRequest(readOnly,route,'PATCH',{title:'Denied'},{'If-Match':etag})).status).toBe(403);
    if (visibility === 'SHARED') await expectPermissions(viewer,false,false);
    else await expectPrivateDenied(viewer);
    await db.prepare('DELETE FROM deck_collaborators WHERE deck_id = ? AND user_id = ?').bind(deck.id,'retrieve-editor').run();
    if (visibility === 'SHARED') {
      await expectPermissions(editor,false,false);
      await expectPermissions(readOnly,false,false);
      expect((await apiRequest(editor,route,'PATCH',{title:'Denied'},{'If-Match':etag})).status).toBe(403);
    } else {
      await expectPrivateDenied(editor);
      await expectPrivateDenied(readOnly);
      expect((await apiRequest(editor,route,'PATCH',{title:'Denied'},{'If-Match':etag})).status).toBe(404);
    }
  }
});

it('enforces real D1 MCP credential lifecycle and audience isolation', async () => {
 const created = await tokens(db, 'migrated', { name: 'Synthetic MCP', days: 30 }, 'mcp');
 const { token, id } = await created.json() as { token: string; id: string };
 const config = { PERSONAL_MCP_URLS_ENABLED: 'true' };
 const call = () => mcp(new Request('https://cards.example/mcp/' + token, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) }), db, config);
 expect((await call()).status).toBe(200);
 expect(await authenticateClient(db, new Request(origin, { headers: { Authorization: 'Bearer ' + token } }))).toBeNull();
 await db.prepare('UPDATE api_tokens SET expires_at = 0 WHERE id = ?').bind(id).run();
 expect((await call()).status).toBe(401);
 await db.prepare('UPDATE api_tokens SET expires_at = ? WHERE id = ?').bind(Date.now() + 60000, id).run();
 await tokens(db, 'migrated', { action: 'revoke', id }, 'mcp');
 expect((await call()).status).toBe(401);
 expect(JSON.stringify(await (await tokens(db, 'migrated', undefined, 'mcp')).json())).not.toContain(token);
});

it('persists owner-only third-party access with revisions and unchanged browser data', async () => {
 const before = await db.prepare("SELECT third_party_access FROM decks WHERE id = 'old-deck'").first();
 expect(before).toEqual({ third_party_access: 'NONE' });
 await db.prepare("INSERT INTO decks(id,owner_id,title,description,visibility,created_at,updated_at) VALUES ('third-party-test','migrated','Test','','SHARED',0,0)").run();
 const get = () => db.prepare("SELECT * FROM decks WHERE id = 'third-party-test'").first<{ revision: number; third_party_access: string }>();
 expect((await get())?.third_party_access).toBe('NONE');
 const progress = JSON.stringify((await db.prepare('SELECT * FROM card_progress').all()).results);
 const cards = JSON.stringify((await db.prepare('SELECT * FROM cards').all()).results);
 const update = (user: string, value: string, revision: number) => setThirdPartyAccess(db,user,{ id: 'third-party-test', third_party_access: value, revision });
 const revision = (await get())!.revision;
 await expect(update('outsider','READ',revision)).rejects.toMatchObject({ status: 403 });
 await db.prepare("INSERT INTO users(id,username,username_key,created_at,last_login_at) VALUES ('tp-editor','TP editor','tp editor',0,0)").run();
 await db.prepare("INSERT INTO deck_collaborators(deck_id,user_id,added_at,added_by) VALUES ('third-party-test','tp-editor',0,'migrated')").run();
 await expect(update('tp-editor','READ',revision)).rejects.toMatchObject({ status: 403 });
 await expect(update('migrated','INVALID',revision)).rejects.toMatchObject({ status: 400 });
 await update('migrated','READ_WRITE',revision);
 await expect(update('migrated','NONE',revision)).rejects.toMatchObject({ status: 409 });
 expect(await resolveThirdPartyPermissions(db,'outsider','third-party-test',{read:true,write:true})).toMatchObject({ read:false,write:false });
 expect(await resolveThirdPartyPermissions(db,'tp-editor','third-party-test',{read:true,write:true})).toMatchObject({ read:true,write:true });
 for (const prefix of ['fc_', 'mcp_']) {
  const response = await handle(new Request(origin + '/api/deck/third-party-access', { method:'POST',headers:{Origin:origin,'Content-Type':'application/json',Authorization:'Bearer '+prefix+'a'.repeat(64)},body:JSON.stringify({id:'third-party-test',revision:revision+1,third_party_access:'NONE'}) }),db,accessCode);
  expect(response.status).toBe(401);
 }
 expect(JSON.stringify((await db.prepare('SELECT * FROM card_progress').all()).results)).toBe(progress);
 expect(JSON.stringify((await db.prepare('SELECT * FROM cards').all()).results)).toBe(cards);
});

it('manages third-party access through owner sessions and rejects cross-origin changes', async () => {
 const owner = new Browser(); await owner.login('Third party owner');
 const { id } = await owner.ok<{id:string}>('deck',{title:'Policy deck',description:'',visibility:'SHARED',primaryLanguage:'en',supportedLanguages:['en']});
 const home = await owner.ok<Home>('home'); const deck = home.decks.find(d => d.id === id)!;
 expect(deck.third_party_access).toBe('NONE');
 const payload = {id, revision:deck.revision,third_party_access:'READ'};
 expect((await owner.request('deck/third-party-access',payload,'https://foreign.test')).response.status).toBe(403);
 expect((await owner.request('deck/third-party-access',payload)).response.status).toBe(200);
 expect((await owner.request('deck/third-party-access',payload)).response.status).toBe(409);
 const outsider = new Browser(); await outsider.login('Third party outsider');
 const visible = (await outsider.ok<Home>('home')).decks.find(d => d.id === id)!;
 expect(visible).toBeDefined(); expect(visible.third_party_access).toBeUndefined();
 expect((await outsider.request('deck/third-party-access',{...payload,revision:deck.revision+1})).response.status).toBe(403);
});

 it('protects production personal MCP management and defaults to read-only', async () => {
 const config = { PERSONAL_MCP_URLS_ENABLED: 'true' };
 const owner = new Browser(); await owner.login('MCP production owner');
 const other = new Browser(); await other.login('MCP production other');
 const request = (cookie: string, body?: object) => handle(new Request(origin + '/api/mcp-urls', {
 method: body ? 'POST' : 'GET', headers: { Cookie: cookie, Origin: origin, 'Content-Type': 'application/json' },
 ...(body ? { body: JSON.stringify(body) } : {})
 }), db, accessCode, config);
 expect((await request('')).status).toBe(401);
 expect((await request('', { name: 'Denied' })).status).toBe(401);
 const created = await request(owner.cookie, { name: 'Production synthetic' });
 expect(created.status).toBe(201);
 const { id } = await created.json() as { id: string };
 expect(await db.prepare('SELECT can_write FROM api_tokens WHERE id = ?').bind(id).first()).toEqual({ can_write: 0 });
 expect(await (await request(other.cookie)).json()).toEqual([]);
 expect((await request(other.cookie, { action: 'revoke', id })).status).toBe(404);
 expect((await request(other.cookie, { action: 'describe', id, description: 'Denied' })).status).toBe(404);
 expect((await request(owner.cookie, { action: 'revoke', id })).status).toBe(200);
 });

it('keeps FTS synchronized after browser, management, translation and import writes',async()=>{
 const cards=(await db.prepare("SELECT c.id,c.translations FROM cards c JOIN decks d ON d.id=c.deck_id WHERE d.owner_id<>'migrated'").all<{id:string;translations:string}>()).results;
 expect(cards.length).toBeGreaterThan(0);
 for(const card of cards){
  expect(await db.prepare('SELECT 1 FROM card_search_keys WHERE card_id=?').bind(card.id).first()).not.toBeNull();
  const rows=(await db.prepare('SELECT language,question,answer FROM card_search WHERE card_id=? ORDER BY language').bind(card.id).all()).results;
  const expected=Object.entries(JSON.parse(card.translations) as Record<string,{question:string;answer:string}>).map(([language,t])=>({language,question:t.question + (('questionDetails' in t && t.questionDetails) ? '\n'+t.questionDetails : ''),answer:t.answer})).sort((a,b)=>a.language<b.language?-1:a.language>b.language?1:0);
  expect(rows).toEqual(expected);
 }
},30000);


it('executes v5 missing/empty/replaced answers exactly as previewed and exports canonical fields',async()=>{
 const browser=new Browser();await browser.login('V4 reimport');
 const source=(answer:string)=>`---\nformatVersion: 5\nprimaryLanguage: en\n---\n## card: stable\n### cardType: question\n### topics\n- Test\n### provenance\ntype: generated\nsources: []\n### en\n#### question\nCanonical question${answer}`;
 const {id}=await browser.import(source('\n#### answer\nOriginal'));
 const [original]=await browser.cards(id);
 for(const [body,expected] of [['','Original'],['\n#### answer',''],['\n#### answer\nReplacement','Replacement']]){
  const preview=await browser.ok<Preview>('import/preview',{source:source(body),target:id});
  expect(preview.rows.find(row=>row.language==='en')?.incoming?.answer).toBe(expected);
  expect(preview.rows.find(row=>row.language==='en')?.answerOperation).toBe(body===''?'preserve':body.endsWith('answer')?'clear':'replace');
  await browser.import(source(body),id,{'0:en':'update'});
  const [card]=await browser.cards(id);expect(card.id).toBe(original.id);expect(card.translations.en.answer).toBe(expected);
  expect(card).not.toHaveProperty('question');expect(card).not.toHaveProperty('answer');expect(card).not.toHaveProperty('simple_opens');
 }
 const backup=await browser.ok<any>('export');expect(backup.version).toBe(3);
 const exported = backup.cards.find((c:any)=>c.id===original.id);
 expect(exported).toMatchObject({priority:3,likelihood:3,creationMode:'UNKNOWN',topics:['TEST'],interviewPriority:null,metadata:{cardType:'question'}});
 expect(exported).not.toHaveProperty('interview_priority');
 expect(backup).not.toHaveProperty('settings');
 expect(backup.cards.find((c:any)=>c.id===original.id).translations.en).toEqual({question:'Canonical question',answer:'Replacement'});
});

it('applies the v5 preview classification payload, preserves progress/raw legacy values and rejects invalid final tasks atomically', async () => {
  const browser = new Browser(); await browser.login('v5 classification patches');
  const { id } = await browser.import(v5Fixture);
  const [original] = await browser.cards(id);
  await db.prepare('UPDATE cards SET interview_priority=5 WHERE id=?').bind(original.id).run();
  const session = await browser.ok<Session>('study/start', { decks: [id], settings: defaults, version: 0 });
  await browser.action(session, 'learn');
  const omitted = (await browser.cards(id))[1];
  // Omitted topic lists must retain even pre-existing non-normalized canonical names.
  await db.prepare("UPDATE card_topics SET topic_name='Java' WHERE card_id=?").bind(original.id).run();
  await browser.import(`---\nformatVersion: 5\n---\n## card: task\n### en\n#### question\nImplement a counter.\n#### answer\nUpdated answer`, id, { '0:en': 'update' });
  expect((await db.prepare('SELECT topic_name FROM card_topics WHERE card_id=?').bind(original.id).all()).results).toEqual([{ topic_name: 'Java' }]);
  const retainedTranslations = (await browser.cards(id))[0].translations;
  const patch = (metadata: string, details = '') => `---\nformatVersion: 5\nprimaryLanguage: en\n---\n## card: task\n${metadata}\n### en\n#### question\nImplement a counter.${details}`;
  const preview = await browser.ok<Preview>('import/preview', { source: patch('### topics\n[Java, Concurrency]\n### priority: 1\n### likelihood: 5\n### creationMode: MANUAL\n### difficulty: 4'), target: id });
  const proposal = preview.rows.find(row => row.classificationChange)!.classificationChange!.after;
  expect(proposal).toMatchObject({ topics: ['CONCURRENCY', 'JAVA'], priority: 1, likelihood: 5, creation_mode: 'MANUAL', metadata: { cardType: 'task' } });
  await browser.import(patch('### topics\n[Java, Concurrency]\n### priority: 1\n### likelihood: 5\n### creationMode: MANUAL\n### difficulty: 4'), id);
  const stored = await db.prepare('SELECT priority,likelihood,creation_mode,metadata,difficulty,interview_priority FROM cards WHERE id=?').bind(original.id).first<any>();
  expect(stored).toMatchObject({ priority: proposal.priority, likelihood: proposal.likelihood, creation_mode: proposal.creation_mode, difficulty: 4, interview_priority: 5 });
  expect(JSON.parse(stored.metadata)).toMatchObject({ cardType: 'task', provenance: proposal.metadata.provenance });
  expect((await db.prepare('SELECT topic_name FROM card_topics WHERE card_id=? ORDER BY topic_name').bind(original.id).all()).results).toEqual(proposal.topics.map(topic_name => ({ topic_name })));
  const [after, other] = await browser.cards(id);
  expect(after).toMatchObject({ id: original.id, times_learned: 1, translations: retainedTranslations }); expect(other).toEqual(omitted);
  const invalidSource = patch('', '\n#### questionDetails');
  const invalid = await browser.ok<Preview>('import/preview', { source: invalidSource, target: id, choices: { '0:en': 'update' } });
  expect(invalid.rows.some(row => row.kind === 'invalid')).toBe(true);
  expect((await browser.request('import/apply', { source: invalidSource, target: id, filename: 'invalid', previewId: id, revision: invalid.deck!.revision, choices: { '0:en': 'update' } })).response.status).toBe(400);
  expect(await browser.cards(id)).toEqual([after, other]);
  const keep = await browser.ok<Preview>('import/preview', { source: invalidSource, target: id, choices: { '0:en': 'keep' } });
  expect(keep.rows.some(row => row.kind === 'invalid')).toBe(false);
  await browser.import(invalidSource, id, { '0:en': 'keep' });
  const clear = patch('### cardType: question\n### topics\n[]\n### priority: null\n### likelihood: null\n### creationMode: null\n### difficulty: null\n### provenance\nnull\n### answerReferences\n[]', '\n#### questionDetails\n#### answer');
  const cleared = await browser.ok<Preview>('import/preview', { source: clear, target: id, choices: { '0:en': 'update' } });
  expect(cleared.rows.find(row => row.classificationChange)?.classificationChange?.after).toMatchObject({ topics: [], priority: 3, likelihood: 3, creation_mode: 'UNKNOWN', metadata: { cardType: 'question', answerReferences: [] } });
  await browser.import(clear, id, { '0:en': 'update' });
  const final = await db.prepare('SELECT priority,likelihood,creation_mode,difficulty,metadata,interview_priority FROM cards WHERE id=?').bind(original.id).first<any>();
  expect(final).toMatchObject({ priority: 3, likelihood: 3, creation_mode: 'UNKNOWN', difficulty: null, interview_priority: 5 });
  expect(JSON.parse(final.metadata)).toEqual({ cardType: 'question', answerReferences: [] });
  expect((await db.prepare('SELECT topic_name FROM card_topics WHERE card_id=?').bind(original.id).all()).results).toEqual([]);
  expect((await browser.cards(id))[0]).toMatchObject({ id: original.id, times_learned: 1, translations: { en: { answer: '', questionDetails: '' }, bg: original.translations.bg } });
});

it('F-001 persists explicit empty details through preview/apply and preserves omitted details and progress', async () => {
  const browser = new Browser(); await browser.login('details presence regression');
  const source = (details = '') => `---\nformatVersion: 5\nprimaryLanguage: en\n---\n## card: presence\n### en\n#### question\nDetails presence?${details}`;
  const { id } = await browser.import(source());
  const [original] = await browser.cards(id);
  expect(original.translations.en).not.toHaveProperty('questionDetails');
  const session = await browser.ok<Session>('study/start', { decks: [id], settings: defaults, version: 0 });
  await browser.action(session, 'learn');
  const explicit = source('\n#### questionDetails');
  const preview = await browser.ok<Preview>('import/preview', { source: explicit, target: id });
  expect(preview.rows.find(row => row.language === 'en')).toMatchObject({ kind: 'conflict', incoming: { questionDetails: '' } });
  await browser.import(explicit, id, { '0:en': 'keep' });
  expect((await browser.cards(id))[0].translations.en).not.toHaveProperty('questionDetails');
  await browser.import(explicit, id, { '0:en': 'update' });
  const [updated] = await browser.cards(id);
  expect(updated).toMatchObject({ id: original.id, times_learned: 1, translations: { en: { questionDetails: '' } } });
  expect((await browser.import(explicit, id)).preview.rows.every(row => row.kind === 'duplicate')).toBe(true);
  await browser.import(source(), id);
  expect((await browser.cards(id))[0]).toEqual(updated);
});

it.each([3, 4])('rejects direct legacy v%s preview and apply with conversion guidance', async version => {
  const browser = new Browser(); await browser.login('v5 legacy diagnostic ' + version);
  const before = (await browser.home()).decks;
  const source = v5Fixture.replace('formatVersion: 5', `formatVersion: ${version}`);
  for (const route of ['import/preview', 'import/apply']) {
    const result = await browser.request<{ error: string }>(route, { source, target: 'new', filename: 'legacy', previewId: null, revision: null });
    expect(result.response.status).toBe(400); expect(result.data.error).toMatch(/requires formatVersion: 5.*Convert legacy/);
  }
  expect((await browser.home()).decks).toEqual(before);
});

it('restores an ambiguous legacy Repeat cycle with history browsing and preserves persisted progress', async () => {
  const browser = new Browser(); await browser.login('IMP008 restoration');
  const { id: deck } = await browser.ok<{ id: string }>('deck', { title: 'Restoration', visibility: 'PRIVATE' });
  for (const question of ['A', 'B', 'C']) await browser.ok('card', { deck, method: 'save', question, answer: question });
  const cards = await browser.cards(deck); const [a, b, c] = cards.map(card => card.id);
  const session = await browser.ok<Session>('study/start', { decks: [deck], settings: { ...defaults, timer: true }, version: 0 });
  const row = await db.prepare('SELECT user_id, session_state FROM study_sessions WHERE id=?').bind(session.id).first<{ user_id: string; session_state: string }>();
  const legacy = JSON.parse(row!.session_state);
  delete legacy.schemaVersion; delete legacy.classification;
  legacy.cycles = { cards: [c, a, b], pending: [a], repeat: [a, b], history: [c, a, b, c, a, b], cursor: 1, cycle: 2, complete: false };
  Object.assign(legacy, { queue: [c, a, b].map(id => ({ id })), current: a, history: legacy.cycles.history,
    cursor: 1, revealed: true, historyRevealed: true, deadline: 12345, remainingMs: 234, answerOverrides: { [a]: true } });
  await db.prepare('UPDATE study_sessions SET session_state=?,current_card_id=? WHERE id=?').bind(JSON.stringify(legacy), a, session.id).run();
  const progress = await db.prepare('SELECT * FROM card_progress WHERE user_id=? ORDER BY card_id').bind(row!.user_id).all();
  const restored = await browser.study();
  expect(restored).toMatchObject({ status: 'ACTIVE', version: session.version + 1, card: { id: a }, historical: true, deadline: 12345, paused: true });
  const persisted = JSON.parse((await db.prepare('SELECT session_state FROM study_sessions WHERE id=?').bind(session.id).first<{session_state: string}>())!.session_state);
  expect(persisted.cycles.live.passed).toEqual([]);
  expect(persisted.cycles.live.frontier).toBe(b);
  delete persisted.schemaVersion; delete persisted.classification; delete persisted.cycles.live;
  expect(persisted).toEqual(legacy);
  expect((await browser.study()).version).toBe(restored.version);
  expect((await db.prepare('SELECT * FROM card_progress WHERE user_id=? ORDER BY card_id').bind(row!.user_id).all()).results).toEqual(progress.results);
  expect((await browser.request('study/action', { id: session.id, version: session.version, action: 'next' })).response.status).toBe(409);
});

it('projects live additions, No Topics options, access loss and restoration without losing the other deck', async () => {
  const owner = new Browser(); await owner.login('IMP008 live owner');
  const guest = new Browser(); await guest.login('IMP008 live guest');
  const { id: shared } = await owner.ok<{id: string}>('deck', { title: 'Shared scope', visibility: 'SHARED' });
  const { id: own } = await guest.ok<{id: string}>('deck', { title: 'Own scope', visibility: 'PRIVATE' });
  await owner.ok('card', { deck: shared, method: 'save', question: 'A', answer: 'A', metadata: { cardType: 'question', topic: 'Only shared', provenance: { type: 'generated', sources: [] } } });
  await guest.ok('card', { deck: own, method: 'save', question: 'B', answer: 'B' });
  const initial = await guest.ok<Session>('study/start', { decks: [shared, own], settings: defaults, version: 0 });
  expect(initial.availableOptions).toMatchObject({ topics: ['ONLY SHARED'], noTopicsAvailable: true });
  await owner.ok('card', { deck: shared, method: 'save', question: 'C', answer: 'C' });
  const grown = await guest.study();
  expect(grown).toMatchObject({ card: { id: initial.card!.id }, remainingInCycle: 3, eligibleTotal: 3 });
  expect((await guest.study()).version).toBe(grown.version);
  await owner.ok('deck', { id: shared, title: 'Shared scope', visibility: 'PRIVATE' });
  const restricted = await guest.study();
  expect(restricted).toMatchObject({ status: 'ACTIVE', card: { deck_id: own }, eligibleTotal: 1, remainingInCycle: 1 });
  expect(restricted.availableOptions.topics).toEqual([]);
  await owner.ok('deck', { id: shared, title: 'Shared scope', visibility: 'SHARED' });
  const restored = await guest.study();
  expect(restored).toMatchObject({ card: { deck_id: own }, remainingInCycle: 3 });
  const learned = await guest.action(restored, 'next');
  expect(learned.card!.id).toBe(initial.card!.id);
});

it('guards live reconciliation against source drift without consuming an unseen replacement frontier', async () => {
  const { studyView, act } = await import('../src/server/sessions');
  const browser = new Browser(); await browser.login('IMP008 source race');
  const { id: deck } = await browser.ok<{ id: string }>('deck', { title: 'Race', visibility: 'PRIVATE' });
  for (const question of ['A', 'B', 'C']) await browser.ok('card', { deck, method: 'save', question, answer: question });
  const session = await browser.ok<Session>('study/start', { decks: [deck], settings: defaults, version: 0 });
  const row = (await db.prepare('SELECT user_id FROM study_sessions WHERE id=?').bind(session.id).first<{user_id: string}>())!;
  const cards = await browser.cards(deck);
  let attempts = 0;
  const racingDb = {
    prepare: db.prepare.bind(db),
    batch: async (statements: D1PreparedStatement[]) => {
      if (++attempts === 1) await db.prepare('DELETE FROM cards WHERE id=?').bind(cards[0].id).run();
      return db.batch(statements);
    },
  } as D1Database;
  const result = await act(racingDb, { id: row.user_id, username: 'Race', settings: '{}' }, { id: session.id, version: session.version, action: 'learn' });
  expect(attempts).toBe(2);
  expect(result).toMatchObject({ status: 'ACTIVE', card: { id: cards[1].id }, remainingInCycle: 2 });
  expect((await db.prepare("SELECT count(*) n FROM study_events WHERE user_id=? AND kind='LEARNED'").bind(row.user_id).first<{n: number}>())!.n).toBe(0);
  expect((await db.prepare("SELECT count(*) n FROM study_events WHERE user_id=? AND card_id=? AND kind='SHOWN'").bind(row.user_id, cards[1].id).first<{n: number}>())!.n).toBe(1);
  expect((await studyView(db, row.user_id))!.version).toBe(result!.version);
});

it('enforces start-only limits while allowing active growth beyond 5000 without truncation', async () => {
  const browser = new Browser(); await browser.login('IMP008 growth');
  const { id: deck } = await browser.ok<{id: string}>('deck', { title: 'Growth', visibility: 'PRIVATE' });
  await browser.ok('card', { deck, method: 'save', question: 'Seed', answer: 'Seed' });
  const session = await browser.ok<Session>('study/start', { decks: [deck], settings: defaults, version: 0 });
  await db.prepare(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<5001)
    INSERT INTO cards(id,deck_id,stable_key,import_key,question_key,position,created_at,updated_at,primary_language,translations,metadata)
    SELECT ? || i, ?, 'growth-' || i, NULL, 'growth-' || i, i, 0, 0, 'en', json_object('en',json_object('question','Q' || i,'answer','A')), '{"cardType":"question"}' FROM n`)
    .bind(deck + '-', deck).run();
  const grown = await browser.study();
  expect(grown).toMatchObject({ status: 'ACTIVE', card: { id: session.card!.id }, remainingInCycle: 5002, eligibleTotal: 5002 });
  expect((await browser.request('study/start', { decks: [deck], settings: defaults, version: grown.version })).response.status).toBe(400);
  expect((await browser.study()).id).toBe(session.id);
  expect((await browser.study()).remainingInCycle).toBe(5002);
});

it.each(['next', 'replace'] as const)('retries unchanged read reconciliation after a concurrent session %s', async mutation => {
  const { studyView } = await import('../src/server/sessions');
  const browser = new Browser(); await browser.login('IMP008 unchanged ' + mutation);
  const { id: deck } = await browser.ok<{ id: string }>('deck', { title: 'Unchanged read', visibility: 'PRIVATE' });
  for (const question of ['A', 'B']) await browser.ok('card', { deck, method: 'save', question, answer: question });
  const session = await browser.ok<Session>('study/start', { decks: [deck], settings: defaults, version: 0 });
  const row = (await db.prepare('SELECT user_id FROM study_sessions WHERE id=?').bind(session.id).first<{ user_id: string }>())!;
  let concurrent: Session | undefined;
  let injected = false;
  const racingDb = {
    prepare(sql: string) {
      const statement = db.prepare(sql);
      if (!sql.includes('ORDER BY selection.key, c.position, c.id')) return statement;
      return {
        bind(...values: unknown[]) {
          const bound = statement.bind(...values);
          return {
            async all() {
              const result = await bound.all();
              if (!injected) {
                injected = true;
                concurrent = mutation === 'next'
                  ? await browser.action(session, 'next')
                  : await browser.ok<Session>('study/start', { decks: [deck], settings: defaults, version: session.version });
              }
              return result;
            },
          };
        },
      };
    },
    batch: db.batch.bind(db),
  } as D1Database;
  const result = await studyView(racingDb, row.user_id);
  expect(injected).toBe(true);
  expect(result).toEqual(concurrent);
  expect((await browser.study()).version).toBe(concurrent!.version);
});

it('browses exhausted history without phantom learning or reopening when work returns', async () => {
  const browser = new Browser(); await browser.login('IMP008 empty navigation');
  const { id: deck } = await browser.ok<{ id: string }>('deck', { title: 'Empty navigation', visibility: 'PRIVATE' });
  for (const question of ['A', 'B']) await browser.ok('card', { deck, method: 'save', question, answer: question });
  let session = await browser.ok<Session>('study/start', { decks: [deck], settings: defaults, version: 0 });
  session = await browser.action(session, 'next');
  const row = (await db.prepare('SELECT user_id,session_state FROM study_sessions WHERE id=?').bind(session.id).first<{user_id: string; session_state: string}>())!;
  const state = JSON.parse(row.session_state);
  state.classification.filters.topics.values = ['MISSING'];
  await db.prepare('UPDATE study_sessions SET session_state=? WHERE id=?').bind(JSON.stringify(state), session.id).run();
  session = await browser.study();
  expect(session).toMatchObject({ status: 'COMPLETE', historical: true, hasPrevious: true, remainingInCycle: 0 });
  const eventsBefore = (await db.prepare('SELECT count(*) n FROM study_events WHERE user_id=?').bind(row.user_id).first<{n: number}>())!.n;
  session = await browser.action(session, 'previous');
  expect(session).toMatchObject({ historical: true, card: { translations: { en: { question: 'A' } } }, remainingInCycle: 0 });
  session = await browser.action(session, 'next');
  expect(session).toMatchObject({ historical: true, card: { translations: { en: { question: 'B' } } }, remainingInCycle: 0 });
  session = await browser.action(session, 'next');
  expect(session).toMatchObject({ status: 'COMPLETE', historical: true, remainingInCycle: 0 });
  expect((await db.prepare('SELECT count(*) n FROM study_events WHERE user_id=?').bind(row.user_id).first<{n: number}>())!.n).toBe(eventsBefore);
  // Ordinary classification restoration, without adding an Apply endpoint.
  const frontier = state.cycles.live.frontier;
  await db.prepare('INSERT INTO card_topics(card_id,topic_name) VALUES (?,?)').bind(frontier, 'MISSING').run();
  session = await browser.study();
  expect(session).toMatchObject({ status: 'COMPLETE', historical: true, remainingInCycle: 0 });
});

it('bounds retries when the session keeps changing during unchanged read reconciliation', async () => {
  const { studyView } = await import('../src/server/sessions');
  const browser = new Browser(); await browser.login('IMP008 read churn');
  const { id: deck } = await browser.ok<{id: string}>('deck', { title: 'Read churn', visibility: 'PRIVATE' });
  await browser.ok('card', { deck, method: 'save', question: 'A', answer: 'A' });
  let session = await browser.ok<Session>('study/start', { decks: [deck], settings: defaults, version: 0 });
  const row = (await db.prepare('SELECT user_id FROM study_sessions WHERE id=?').bind(session.id).first<{user_id: string}>())!;
  let attempts = 0;
  const racingDb = {
    prepare(sql: string) {
      const statement = db.prepare(sql);
      if (!sql.includes('ORDER BY selection.key, c.position, c.id')) return statement;
      return { bind(...values: unknown[]) {
        const bound = statement.bind(...values);
        return { async all() {
          const result = await bound.all();
          attempts++;
          session = await browser.action(session, 'show');
          return result;
        } };
      } };
    }, batch: db.batch.bind(db),
  } as D1Database;
  await expect(studyView(racingDb, row.user_id)).rejects.toMatchObject({ status: 409 });
  expect(attempts).toBe(3);
  expect(await browser.study()).toEqual(session);
});

it('rejects a view if the session changes during final card materialization', async () => {
  const { studyView } = await import('../src/server/sessions');
  const browser = new Browser(); await browser.login('IMP008 final read guard');
  const { id: deck } = await browser.ok<{id: string}>('deck', { title: 'Final read guard', visibility: 'PRIVATE' });
  await browser.ok('card', { deck, method: 'save', question: 'A', answer: 'A' });
  const session = await browser.ok<Session>('study/start', { decks: [deck], settings: defaults, version: 0 });
  const row = (await db.prepare('SELECT user_id FROM study_sessions WHERE id=?').bind(session.id).first<{user_id: string}>())!;
  let concurrent: Session | undefined;
  const racingDb = {
    prepare(sql: string) {
      const statement = db.prepare(sql);
      if (!sql.includes('WHERE c.id = ? AND (d.owner_id')) return statement;
      return { bind(...values: unknown[]) {
        const bound = statement.bind(...values);
        return { async first() {
          const result = await bound.first();
          concurrent = await browser.action(session, 'show');
          return result;
        } };
      } };
    }, batch: db.batch.bind(db),
  } as D1Database;
  await expect(studyView(racingDb, row.user_id)).rejects.toMatchObject({ status: 409 });
  expect(concurrent!.version).toBeGreaterThan(session.version);
  expect(await browser.study()).toEqual(concurrent);
});

async function imp009Fixture(name: string) {
  const browser = new Browser(); await browser.login('IMP009 ' + name);
  const { id: deck } = await browser.ok<{id: string}>('deck', { title: name, visibility: 'PRIVATE' });
  for (const question of ['A', 'B', 'C', 'D']) await browser.ok('card', { deck, method: 'save', question, answer: question });
  const cards = await browser.cards(deck);
  const [a, b, c, d] = cards.map(card => card.id);
  await db.batch([
    db.prepare("UPDATE cards SET priority=1,likelihood=2,creation_mode='AI' WHERE id=?").bind(a),
    db.prepare(`UPDATE cards SET priority=5,likelihood=4,creation_mode='MANUAL',metadata='{"cardType":"task"}',
      translations=json_set(translations,'$.en.questionDetails','Implement B') WHERE id=?`).bind(b),
    db.prepare("UPDATE cards SET priority=3,likelihood=2,creation_mode='UNKNOWN' WHERE id=?").bind(c),
    db.prepare(`UPDATE cards SET priority=2,likelihood=4,creation_mode='AI',metadata='{"cardType":"task"}',
      translations=json_set(translations,'$.en.questionDetails','Implement D') WHERE id=?`).bind(d),
    ...[a, c, d].map((id, index) => db.prepare('INSERT INTO card_topics VALUES (?,?)').bind(id, index === 2 ? 'Y' : 'X')),
  ]);
  const session = await browser.ok<Session>('study/start', { decks: [deck], settings: { ...defaults, timer: true }, version: 0 });
  const row = (await db.prepare('SELECT user_id,session_state FROM study_sessions WHERE id=?').bind(session.id).first<{user_id: string; session_state: string}>())!;
  const classification = JSON.parse(row.session_state).classification;
  const stored = async () => JSON.parse((await db.prepare('SELECT session_state FROM study_sessions WHERE user_id=?').bind(row.user_id).first<{session_state: string}>())!.session_state);
  return { browser, deck, a, b, c, d, session, classification, user: row.user_id, stored };
}

it('atomically applies all five predicates, No Topics and sorting without writing preferences or resetting timer/progress', async () => {
  const f = await imp009Fixture('Apply predicates');
  const { browser, a, b, c, d } = f;
  const preferences = (await browser.home()).settings;
  const filters = { topics: { values: [' x '], includeNoTopics: true }, priorities: [5], likelihoods: [4], creationModes: ['MANUAL'], cardTypes: ['task'] };
  let session = await browser.ok<Session>('study/configure', { id: f.session.id, version: f.session.version, filters, sorting: { field: 'priority', direction: 'asc' } });
  expect(session).toMatchObject({ status: 'ACTIVE', version: f.session.version + 1, card: { id: b }, eligibleTotal: 1, remainingInCycle: 1 });
  expect(session.applied!.filters.topics).toEqual({ values: ['X'], includeNoTopics: true });
  expect(session.availableOptions).toMatchObject({ topics: ['X', 'Y'], noTopicsAvailable: true, priorities: [1, 2, 3, 5] });
  const deadline = session.deadline;
  const history = (await f.stored()).history;
  session = await browser.ok<Session>('study/configure', { id: session.id, version: session.version, filters: f.classification.filters, sorting: { field: 'priority', direction: 'asc' } });
  expect(session.card!.id).toBe(b); expect(session.deadline).toBe(deadline);
  expect((await f.stored()).cycles.pending).toEqual([a, d, c]);
  expect((await f.stored()).history).toEqual(history);
  expect((await browser.home()).settings).toEqual(preferences);
  const stale = await browser.request('study/configure', { id: session.id, version: session.version - 1, ...f.classification });
  expect(stale.response.status).toBe(409);
  const identical = await browser.ok<Session>('study/configure', { id: session.id, version: session.version, ...session.applied });
  expect(identical.version).toBe(session.version + 1);
});

it('sorts each pending field in both directions and restores default order without moving frontier', async () => {
  const f = await imp009Fixture('Sort matrix');
  const { a, b, c, d } = f;
  const cases = [
    ['topics', [c, d, b], [d, c, b]], ['priority', [d, c, b], [b, c, d]],
    ['likelihood', [c, b, d], [b, d, c]], ['creationMode', [d, b, c], [b, d, c]],
    ['cardType', [c, b, d], [b, d, c]],
  ] as const;
  let session = f.session;
  for (const [field, asc, desc] of cases) for (const direction of ['asc', 'desc'] as const) {
    const version = session.version;
    session = await f.browser.ok<Session>('study/configure', { id: session.id, version, filters: f.classification.filters, sorting: { field, direction } });
    expect(session).toMatchObject({ version: version + 1, card: { id: a }, deadline: f.session.deadline });
    expect((await f.stored()).cycles.pending).toEqual(direction === 'asc' ? asc : desc);
  }
  session = await f.browser.ok<Session>('study/configure', { id: session.id, version: session.version, ...f.classification });
  expect((await f.stored()).cycles.pending).toEqual([b, c, d]);
});

it('keeps accessible history through Apply and only consumes the frontier after forward browsing reaches it', async () => {
  const f = await imp009Fixture('History Apply');
  let session = await f.browser.action(f.session, 'next');
  session = await f.browser.action(session, 'previous');
  const passed = (await f.stored()).cycles.live.passed;
  const history = (await f.stored()).history;
  session = await f.browser.ok<Session>('study/configure', { id: session.id, version: session.version,
    filters: { ...f.classification.filters, cardTypes: ['task'] }, sorting: { field: 'priority', direction: 'asc' } });
  expect(session).toMatchObject({ card: { id: f.a }, historical: true });
  expect((await f.stored()).history).toEqual(history);
  session = await f.browser.action(session, 'learn');
  expect(session.card!.id).toBe(f.a); // explicit learn cannot consume a different frontier
  session = await f.browser.action(session, 'next');
  expect(session.card!.id).toBe(f.b);
  expect((await f.stored()).cycles.live.passed).toEqual(passed);
  session = await f.browser.action(session, 'next');
  expect(session.card!.id).toBe(f.d);
  expect((await f.stored()).cycles.live.passed).toEqual([f.a, f.b]);
});

it('completes terminally, wraps history without events, and restarts with settings/Repeat and persistent progress intact', async () => {
  const f = await imp009Fixture('Restart lifecycle');
  let session = await f.browser.action(f.session, 'repeat');
  session = await f.browser.ok<Session>('study/configure', { id: session.id, version: session.version,
    filters: { ...f.classification.filters, priorities: [5] }, sorting: { field: 'priority', direction: 'desc' } });
  session = await f.browser.action(session, 'learn');
  expect(session).toMatchObject({ status: 'COMPLETE', historical: true, deadline: null, remainingInCycle: 0 });
  const applied = session.applied;
  const completed = await f.stored();
  expect(completed.cycles.repeat).toEqual([f.a]);
  const progress = (await db.prepare('SELECT * FROM card_progress WHERE user_id=? ORDER BY card_id').bind(f.user).all()).results;
  const events = (await db.prepare('SELECT * FROM study_events WHERE user_id=? ORDER BY rowid').bind(f.user).all()).results;
  const first = await f.browser.action(session, 'next');
  expect(first).toMatchObject({ status: 'COMPLETE', historical: true, card: { id: f.a } });
  session = await f.browser.action(first, 'previous');
  expect(session.card!.id).toBe(f.b);
  expect((await db.prepare('SELECT * FROM study_events WHERE user_id=? ORDER BY rowid').bind(f.user).all()).results).toEqual(events);
  for (const action of ['resume', 'repeat', 'language', 'show', 'learn'])
    expect((await f.browser.request('study/action', { id: session.id, version: session.version, action })).response.status).toBe(409);
  expect((await f.browser.request('study/configure', { id: session.id, version: session.version, ...f.classification })).response.status).toBe(409);
  await f.browser.ok('card', { deck: f.deck, method: 'save', question: 'New matching', answer: 'A' });
  expect((await f.browser.study()).status).toBe('COMPLETE');
  session = await f.browser.study();
  const restarted = await f.browser.ok<Session>('study/restart', { id: session.id, version: session.version });
  expect(restarted.id).not.toBe(session.id);
  expect(restarted).toMatchObject({ status: 'ACTIVE', card: { id: f.b }, applied, historical: false });
  const state = await f.stored();
  expect(state.cycles).toMatchObject({ cycle: 0, repeat: [f.a], history: [f.b], live: { passed: [], admittedNew: [] } });
  expect(state.answerOverrides).toEqual({});
  const after = (await db.prepare('SELECT * FROM card_progress WHERE user_id=? ORDER BY card_id').bind(f.user).all()).results;
  expect(after.map(row => ({ ...row, times_shown: 0, last_shown_at: null }))).toEqual(progress.map(row => ({ ...row, times_shown: 0, last_shown_at: null })));
  expect((await db.prepare("SELECT count(*) n FROM study_events WHERE user_id=? AND kind='RESET'").bind(f.user).first<{n: number}>())!.n).toBe(0);
});

it('rejects invalid or cross-origin Apply and failed Restart without changing the retained session', async () => {
  const f = await imp009Fixture('Validation');
  const base = { id: f.session.id, version: f.session.version, ...f.classification };
  for (const patch of [{ extra: true }, { filters: { ...f.classification.filters, priorities: [null] } }, { sorting: { field: 'default', direction: 'desc' } }, { filters: {} }])
    expect((await f.browser.request('study/configure', { ...base, ...patch })).response.status).toBe(400);
  expect((await f.browser.request('study/configure', base, 'https://other.example')).response.status).toBe(403);
  expect((await new Browser().request('study/configure', base)).response.status).toBe(401);
  expect((await f.browser.study()).version).toBe(f.session.version);
  const complete = await f.browser.ok<Session>('study/configure', { ...base, filters: { ...f.classification.filters, topics: { values: ['MISSING'], includeNoTopics: false } } });
  expect(complete.status).toBe('COMPLETE');
  await db.prepare('DELETE FROM decks WHERE id=?').bind(f.deck).run();
  const retained = await f.browser.study();
  const before = await f.stored();
  expect((await f.browser.request('study/restart', { id: retained.id, version: retained.version })).response.status).toBe(404);
  expect(await f.stored()).toEqual(before);
});

it.each(['source', 'session'] as const)('guards Apply against concurrent %s changes without stale events or silent overwrite', async race => {
  const { configure } = await import('../src/server/sessions');
  const f = await imp009Fixture('Apply race ' + race);
  let attempts = 0;
  let winner: Session | undefined;
  const racingDb = {
    prepare: db.prepare.bind(db),
    batch: async (statements: D1PreparedStatement[]) => {
      if (++attempts === 1) {
        if (race === 'source') await db.prepare('DELETE FROM cards WHERE id=?').bind(f.a).run();
        else winner = await f.browser.action(f.session, 'next');
      }
      return db.batch(statements);
    },
  } as D1Database;
  const request = { id: f.session.id, version: f.session.version, ...f.classification, sorting: { field: 'priority', direction: 'asc' } };
  if (race === 'session') {
    await expect(configure(racingDb, { id: f.user, username: 'Race', settings: '{}' }, request)).rejects.toMatchObject({ status: 409 });
    expect(await f.browser.study()).toEqual(winner);
  } else {
    const result = await configure(racingDb, { id: f.user, username: 'Race', settings: '{}' }, request);
    expect(attempts).toBe(2);
    expect(result).toMatchObject({ version: f.session.version + 1, card: { id: f.d } });
    expect((await db.prepare("SELECT count(*) n FROM study_events WHERE user_id=? AND card_id=? AND kind='SHOWN'").bind(f.user, f.d).first<{n: number}>())!.n).toBe(1);
  }
});

it('retains a completed session when Restart exceeds the ordinary 5000-card limit', async () => {
  const f = await imp009Fixture('Restart limit');
  let session = await f.browser.ok<Session>('study/configure', { id: f.session.id, version: f.session.version,
    filters: { ...f.classification.filters, priorities: [4] }, sorting: f.classification.sorting });
  expect(session.status).toBe('COMPLETE');
  await db.prepare(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<5001)
    INSERT INTO cards(id,deck_id,stable_key,question_key,position,created_at,updated_at,primary_language,translations,metadata)
    SELECT ? || i, ?, 'restart-' || i, 'restart-' || i, i+10, 0, 0, 'en', json_object('en',json_object('question','Q' || i,'answer','A')), '{"cardType":"question"}' FROM n`)
    .bind(f.deck + '-limit-', f.deck).run();
  session = await f.browser.study();
  const before = await f.stored();
  expect((await f.browser.request('study/restart', { id: session.id, version: session.version })).response.status).toBe(400);
  expect(await f.stored()).toEqual(before);
  expect((await f.browser.study()).id).toBe(session.id);
});

it('applies each classification predicate independently through the browser contract', async () => {
  const f = await imp009Fixture('Individual predicates');
  let session = f.session;
  const cases = [
    [{ topics: { values: ['X'], includeNoTopics: false } }, f.a, [f.c]],
    [{ topics: { values: [], includeNoTopics: true } }, f.b, []],
    [{ priorities: [5] }, f.b, []], [{ likelihoods: [2] }, f.a, [f.c]],
    [{ creationModes: ['AI'] }, f.a, [f.d]], [{ cardTypes: ['task'] }, f.b, [f.d]],
  ] as const;
  for (const [filter, frontier, pending] of cases) {
    session = await f.browser.ok<Session>('study/start', { decks: [f.deck], settings: defaults, version: session.version });
    session = await f.browser.ok<Session>('study/configure', { id: session.id, version: session.version,
      filters: { ...f.classification.filters, ...filter }, sorting: f.classification.sorting });
    expect(session).toMatchObject({ card: { id: frontier }, eligibleTotal: pending.length + 1 });
    expect((await f.stored()).cycles.pending).toEqual(pending);
  }
});
