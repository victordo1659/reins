import { archiveChat, unarchiveChat } from './api.js';
import { CHAT_GONE, say } from './appEvents.js';
import { BgChip } from './BgChip.js';
import { downloadChat } from './chat-export.js';
import type { Tab } from './editorState.js';
import { Icon } from './icons.js';
import { Pop } from './Pop.js';
import { title, type Sess } from './state.js';

// Two tabs; the Playbook is every tab but chat (Visual and Code are its own switch, locks and 	ext underneath)
const TABS: Array<[Tab, string]> = [['chat', 'Chat'], ['blocks', 'Playbook']];
const project = (cwd: string) => cwd.split(/[\\/]/).filter(Boolean).at(-1) ?? cwd;

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** Archive stops the chat's engine and moves it under Archived. The toast's Undo brings it back. CHAT_GONE tells the app to read the chat again. */
function archive(id: string) {
  const changed = () => window.dispatchEvent(new CustomEvent<string>(CHAT_GONE, { detail: id }));
  archiveChat(id).then(() => {
    changed();
    const run = () => { unarchiveChat(id).then(changed).catch((e) => say(message(e))); };
    say('Chat archived.', { calm: true, action: { label: 'Undo', run } });
  }).catch((e) => say(message(e)));
}

/** onClose is no longer used (Archive posts from here); Chat.tsx still passes it, and T12 removes it. */
/** The session's title bar: where it is, its tabs, and More. `compress` is the words why it can't, if it can't. */
export function TitleBar({ sess, tab, onTab, run, compress, onCompress, onRename }: {
  sess: Sess; tab: Tab; onTab: (t: Tab) => void; run?: { name: string; go: () => void }; compress: string | undefined; onCompress: () => void; onRename: () => void; onClose: () => void;
}) {
  return (
    <header className="titlebar">
      <div className="crumb" title={sess.cwd}><span className="p">{project(sess.cwd)}</span><Icon name="chev" /><h2 className="s">{title(sess)}</h2></div>
      <BgChip sess={sess} onError={(m) => say(m)} />
      <div className="seg" role="tablist">
        {TABS.map(([t, words]) => <button key={t} role="tab" aria-selected={(tab === 'chat') === (t === 'chat')} onClick={() => onTab(t)}>{words}</button>)}
      </div>
      <span className="grow" />
      {run && <button className="rlbtn" title="Run this playbook in this session" onClick={run.go}><Icon name="play" />Run {run.name}</button>}
      <Pop icon="dots" label="More">
        {(close) => (
          <>
            <button role="menuitem" className="mi" disabled={compress !== undefined} title={compress ?? 'Summarise the conversation so far to free context. It costs one model call.'}
              onClick={() => { close(); onCompress(); }}>Compress context<small>shortens what the AI rereads, 1 call</small></button>
            <button role="menuitem" className="mi" onClick={() => { close(); onRename(); }}>Rename</button>
            <button role="menuitem" className="mi" onClick={() => { close(); downloadChat(sess.id, title(sess)).catch((e) => say(`Could not export the chat: ${message(e)}`)); }}>Export</button>
            <div className="sepline" role="separator" />
            <button role="menuitem" className="mi danger" disabled={sess.archived === true} onClick={() => { close(); archive(sess.id); }}>Archive</button>
          </>
        )}
      </Pop>
    </header>
  );
}
