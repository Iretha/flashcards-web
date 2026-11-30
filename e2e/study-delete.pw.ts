import { test, expect, type Page } from '@playwright/test';

test('study deletion requires confirmation and owner or collaborator access', async ({ page, browser }) => {
  const suffix = Date.now();
  const editorContext = await browser.newContext();
  const viewerContext = await browser.newContext();
  const editor = await editorContext.newPage();
  const viewer = await viewerContext.newPage();
  async function post(tab: Page, route: string, data: object) {
    return tab.request.post('/api/' + route, { headers: { Origin: new URL(tab.url()).origin }, data });
  }
  async function start(tab: Page) {
    await tab.reload();
    await tab.getByRole('checkbox', { name: /Delete study/ }).check();
    await tab.getByRole('checkbox', { name: 'Enable timer' }).uncheck();
    await tab.getByRole('button', { name: 'Start studying', exact: true }).click();
    await expect(tab.locator('.study-active')).toBeVisible();
  }
  try {
    for (const [tab, role] of [[page, 'Owner'], [editor, 'Editor'], [viewer, 'Viewer']] as const) {
      await tab.goto('/');
      await tab.getByLabel('Username', { exact: true }).fill(role + '-delete-' + suffix);
      await tab.getByLabel('Access code').fill('v3-e2e');
      await tab.getByRole('button', { name: 'Sign in', exact: true }).click();
      await expect(tab.getByText('Deck library', { exact: true })).toBeVisible();
    }
    const response = await post(page, 'deck', { title: 'Delete study ' + suffix, visibility: 'SHARED', primaryLanguage: 'en', supportedLanguages: ['en', 'bg'] });
    expect(response.ok()).toBeTruthy();
    const { id: deck } = await response.json();
    expect((await post(page, 'collaborators', { deck, method: 'add', username: 'Editor-delete-' + suffix })).ok()).toBeTruthy();
    for (const question of ['Delete first?', 'Delete second?', 'Keep third?']) {
      expect((await post(page, 'card', { deck, method: 'save', translations: { en: { question, answer: 'Answer' }, bg: { question: 'BG ' + question, answer: 'Отговор' } } })).ok()).toBeTruthy();
    }
    await start(viewer);
    await expect(viewer.getByRole('button', { name: 'Delete question', exact: true })).toHaveCount(0);
    const cards = await (await page.request.get('/api/cards?deck=' + deck)).json();
    expect((await post(viewer, 'card', { deck, id: cards[0].id, method: 'delete' })).status()).toBe(404);

    await start(page);
    const toolbar = page.getByRole('group', { name: 'Study controls', exact: true });
    const actions = page.locator('.study-card-actions');
    const remove = actions.getByRole('button', { name: 'Delete question', exact: true });
    await expect(toolbar.getByRole('button', { name: 'Delete question' })).toHaveCount(0);
    await expect(actions.locator('button').first()).toHaveAttribute('aria-label', 'Delete question');
    await expect(actions.getByRole('switch', { name: 'Repeat' })).toBeVisible();
    page.once('dialog', async dialog => { expect(dialog.message()).toContain('cannot be undone'); await dialog.dismiss(); });
    await remove.click();
    await expect(page.locator('.study-question')).toContainText('Delete first?');
    expect(await (await page.request.get('/api/cards?deck=' + deck)).json()).toHaveLength(3);
    page.once('dialog', dialog => dialog.accept());
    await remove.click();
    await expect(page.locator('.study-question')).toContainText('Delete second?');
    expect(await (await page.request.get('/api/cards?deck=' + deck)).json()).toHaveLength(2);

    await start(editor);
    await expect(editor.locator('.study-question')).toContainText('Delete second?');
    editor.once('dialog', dialog => dialog.accept());
    await editor.getByRole('button', { name: 'Delete question', exact: true }).click();
    await expect(editor.locator('.study-question')).toContainText('Keep third?');
    const remaining = await (await page.request.get('/api/cards?deck=' + deck)).json();
    expect(remaining).toHaveLength(1);
    expect(remaining[0].translations.en.question).toBe('Keep third?');
    expect(remaining[0].translations.bg.question).toBe('BG Keep third?');
  } finally {
    await editorContext.close();
    await viewerContext.close();
  }
});
