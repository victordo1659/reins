import { say } from './appEvents.js';
import { BgChip } from './BgChip.js';
import { downloadChat } from './chat-export.js';
import { archiveWithUndo } from './ContextMenu.js';
import type { Tab } from './editorState.js';
import { Icon } from './icons.js';
import { Pop } from './Pop.js';
import { title, type Sess } from './state.js';

const project = (cwd: string) => cwd.split(/[\\/]/).filter(Boolean).at(-1) ?? cwd;

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The chat's title bar: where it is, its Playbook and Files, and More. `compress` is the words why it can't, if it can't. */
export function TitleBar({ sess, tab, onTab, files, run, compress, onCompress, onRename }: {
  sess: Sess; tab: Tab; onTab: (t: Tab) => void; files?: { open: boolean; toggle: () => void }; run?: { name: string; go: () => void }; compress: string | undefined; onCompress: () => void; onRename: () => void;
}) {
  return (
    <header className="titlebar">
      <div className="crumb" title={sess.cwd}><span className="p">{project(sess.cwd)}</span><Icon name="chev" /><h2 className="s">{title(sess)}</h2></div>
      <BgChip sess={sess} onError={(m) => say(m)} />
      {/* the Playbook is every tab but chat (Visual and Code are its own switch) */}
      <button type="button" className="rlbtn" onClick={() => onTab(tab === 'chat' ? 'blocks' : 'chat')}>{tab === 'chat' ? 'Playbook' : 'Back to chat'}</button>
      {files && <button type="button" className="rlbtn" aria-pressed={files.open} onClick={files.toggle}>Files</button>}
      <span className="grow" />
      {run && <button className="rlbtn" title="Run this playbook in this chat" aria-label={`Run ${run.name}`} onClick={run.go}><Icon name="play" /><span className="rltx">Run {run.name}</span></button>}
      <Pop icon="dots" label="More">
        {(close) => (
          <>
            {run && <button role="menuitem" className="mi rl-in" onClick={() => { close(); run.go(); }}>Run {run.name}</button>}
            <button role="menuitem" className="mi" disabled={compress !== undefined} title={compress ?? 'Summarise the conversation so far to free context. It costs one model call.'}
              onClick={() => { close(); onCompress(); }}>Compress context<small>shortens what the AI rereads, 1 call</small></button>
            <button role="menuitem" className="mi" onClick={() => { close(); onRename(); }}>Rename</button>
            <button role="menuitem" className="mi" onClick={() => { close(); downloadChat(sess.id, title(sess)).catch((e) => say(`Could not export the chat: ${message(e)}`)); }}>Export</button>
            <div className="sepline" role="separator" />
            <button role="menuitem" className="mi danger" disabled={sess.archived === true} onClick={() => { close(); archiveWithUndo(sess.id); }}>Archive</button>
          </>
        )}
      </Pop>
    </header>
  );
}
