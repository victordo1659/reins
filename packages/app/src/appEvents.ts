// Window events that cross the app's parts, so a task need not thread a prop through App.tsx.

export const SAY = 'reins:say';
/** A `CustomEvent<string>`: the text of a sent message to put back in the box (T5 sends, T6 listens). */
export const EDIT_MESSAGE = 'reins:edit-message';
/** A `CustomEvent<string>`: the id of a chat that was archived or deleted. */
export const CHAT_GONE = 'reins:chat-gone';
/** A `CustomEvent<string>`: show this parallel run on the Agents board. */
export const OPEN_RUN = 'reins:open-run';

export interface Say { text: string; calm?: boolean; action?: { label: string; run: () => void } }

/** Shows a toast. A plain one is an error (red, role alert). `calm` is a quiet note; an `action` adds one button and keeps the toast longer. */
export const say = (text: string, opts: Omit<Say, 'text'> = {}): void => { window.dispatchEvent(new CustomEvent<Say>(SAY, { detail: { text, ...opts } })); };
