import type { Page } from 'playwright';

/**
 * The welcome opens on a first run (no first-run marker) and while no provider is ready, over everything, and a modal dialog blocks every key and click.
 * A test that is not about it calls this once per page: the list answers "not a first run" (so the dialog never pops up between two steps of a test),
 * and if the dialog still opens (no provider is ready), it presses Not now whenever it is in the way of an action.
 */
export async function skipWelcome(page: Page): Promise<void> {
  await page.route('**/api/mods', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const res = await route.fetch();
    await route.fulfill({ response: res, json: { ...(await res.json() as object), firstRun: false } });
  });
  await page.addLocatorHandler(page.getByRole('dialog', { name: 'Welcome to Reins' }), async (welcome) => {
    await welcome.getByRole('button', { name: 'Not now' }).click();
  });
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
