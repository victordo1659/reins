import type { Locator, Page } from 'playwright';

/**
 * The app's one dropdown (a button with role combobox and a popup listbox) replaced every native select. Open `box`, click the entry whose value or whose words are `option`.
 * The popup is a sibling of the button; there is only ever one open.
 */
export async function choose(box: Locator, option: string): Promise<void> {
  await box.click();
  const menu = box.page().locator('.dd-menu');
  const byValue = menu.locator(`[role=option][data-value=${JSON.stringify(option)}]`);
  await menu.waitFor();
  await ((await byValue.count()) ? byValue : menu.getByRole('option', { name: option, exact: true })).click();
  await menu.waitFor({ state: 'detached' });
}

/** `choose` on the combobox named `label` inside `scope` (the page or any part of it). */
export const pick = (scope: Page | Locator, label: string | RegExp, option: string): Promise<void> =>
  choose(scope.getByRole('combobox', { name: label, ...(typeof label === 'string' ? { exact: true } : {}) }), option);

/** The value of a dropdown (what `inputValue()` said of a select). */
export const chosen = async (box: Locator): Promise<string | null> => box.getAttribute('data-value');

/** The words of every entry of a dropdown, in order (what `locator('option').allInnerTexts()` said of a select); the list is opened and closed again. */
export async function optionTexts(box: Locator): Promise<string[]> {
  await box.click();
  const menu = box.page().locator('.dd-menu');
  await menu.waitFor();
  const texts = await menu.getByRole('option').allInnerTexts();
  await box.press('Escape');
  await menu.waitFor({ state: 'detached' });
  return texts;
}

/**
 * The welcome opens on a first run (no first-run marker) and while no provider is ready, over everything, and a modal dialog blocks every key and click.
 * A test that is not about it calls this once per page: the server answers "not a first run" (so the dialog never pops up between two steps of a test),
 * and if the dialog still opens (no provider is ready), it presses Not now whenever it is in the way of an action.
 */
export async function skipWelcome(page: Page): Promise<void> {
  await openFolders(page);
  await page.route('**/api/mods/first-run', (route) => route.fulfill({ json: { firstRun: false } }));
  await page.addLocatorHandler(page.getByRole('dialog', { name: 'Welcome to Reins' }), async (welcome) => {
    await welcome.getByRole('button', { name: 'Not now' }).click();
  });
}

/** The folders of the chat list are closed at first; a test that looks for a chat's row starts with all of them open. */
export const openFolders = (page: Page): Promise<unknown> =>
  page.addInitScript(`try { if (!localStorage.getItem('reins-folders')) localStorage.setItem('reins-folders', '{"all":true,"not":[]}'); } catch { /* no storage on this page */ }`);

/** Click a chat in the sidebar's list, by (part of) its name. */
export async function openChat(page: Page, name: string | RegExp): Promise<void> {
  await page.getByRole('navigation', { name: 'Chats' }).locator('button.item', { hasText: name }).first().click();
}

/** The Settings place, then the row `label` of its list. */
export async function openSetting(page: Page, label: string): Promise<void> {
  await page.getByRole('navigation', { name: 'Views' }).getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('main', { name: 'Settings' }).getByRole('button', { name: label, exact: true }).click();
}

/** The chat's title bar has one button: "Playbook", or "Back to chat" while the playbook shows. Press it only if the other side shows. */
async function flip(page: Page, name: 'Playbook' | 'Back to chat'): Promise<void> {
  const bar = page.locator('header.titlebar');
  await bar.first().waitFor();
  const button = bar.getByRole('button', { name, exact: true });
  if (await button.count()) await button.first().click();
}
export const toChat = (page: Page): Promise<void> => flip(page, 'Back to chat');
export const toPlaybook = (page: Page): Promise<void> => flip(page, 'Playbook');

/** Running is a tab of the Agents place. */
export async function openRunning(page: Page): Promise<void> {
  await page.getByRole('navigation', { name: 'Views' }).getByRole('button', { name: 'Agents', exact: true }).click();
  await page.getByRole('tab', { name: 'Running now' }).click();
}

/** Wait for the first screen. The front door shows while no chat is open; there, open the Agents view with its icon (the board shows once a chat exists). */
export async function toBoard(page: Page): Promise<void> {
  const board = page.getByRole('main', { name: 'Agents' });
  const door = page.getByRole('main', { name: 'Front door' });
  await board.or(door).first().waitFor();
  if (await board.count()) return;
  await page.getByRole('navigation', { name: 'Views' }).getByRole('button', { name: 'Agents', exact: true }).click();
  await board.or(door).first().waitFor();
}

/** Opens every folded section as it appears (the Mods page folds its groups): for a test that is about the rows. */
export const unfold = (page: Page) => page.addInitScript(`new MutationObserver(() => { for (const b of document.querySelectorAll('.pfold[aria-expanded="false"]')) b.click(); }).observe(document, { childList: true, subtree: true });`);
