import type { Page } from 'playwright';

/** Wait for the first screen. The front door shows while no chat is open; there, open the Agents view with its icon (the board shows once a chat exists). */
export async function toBoard(page: Page): Promise<void> {
  const board = page.getByRole('main', { name: 'Agents' });
  const door = page.getByRole('main', { name: 'Front door' });
  await board.or(door).first().waitFor();
  if (await board.count()) return;
  await page.getByRole('navigation', { name: 'Views' }).getByRole('button', { name: 'Agents', exact: true }).click();
  await board.or(door).first().waitFor();
}
