import { reach } from './api.js';

/** The file name a chat is saved under: the title as a lower-case slug (letters and digits, single dashes, 60 characters at most), `chat` when empty, plus `.md`. */
export function exportName(title: string): string {
  const slug = title.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-/, '').slice(0, 60).replace(/-$/, '');
  return `${slug || 'chat'}.md`;
}

/** Fetch the chat as Markdown with the app's token and save it as `exportName(title)`. */
export async function downloadChat(id: string, title: string): Promise<void> {
  // api.ts keeps its token private and its calls read JSON, so this reads the same session key itself.
  const res = await reach(`/api/sessions/${id}/export`, { headers: { authorization: `Bearer ${sessionStorage.getItem('reins-token')}` } });
  if (!res.ok) throw new Error(`Export failed (${res.status})`);
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = exportName(title);
  document.body.append(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
