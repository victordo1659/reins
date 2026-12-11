import { useEffect, useRef, useState } from 'react';
import type { Media } from '@reins/core';
import { blobUrl, getBlob, mediaPath } from './api.js';

/** The object URL of a stored file, read with the token. Nothing until it arrives; `bad` when the read failed. */
export function useMediaUrl(sha: string): { src?: string; bad: boolean } {
  const [r, setR] = useState<{ src?: string; bad: boolean }>({ bad: false });
  useEffect(() => {
    let on = true;
    blobUrl(mediaPath(sha)).then((src) => on && setR({ src, bad: false }), () => on && setR({ bad: true }));
    return () => { on = false; };
  }, [sha]);
  return r;
}

const size = (n: number) => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

/** The small picture of an image chip (the composer's), else the name. */
export function Thumb({ media }: { media: Media }) {
  const { src } = useMediaUrl(media.sha);
  return media.kind === 'image' && src ? <img className="mthumb" src={src} alt={media.name} /> : <span className="mname">{media.name} <span className="faint">{size(media.size)}</span></span>;
}

const TEXT_MAX = 512 * 1024;
const readable = (m: Media) => m.mime.startsWith('text/') || m.mime === 'application/json';

/** One stored file, as large as the window allows: a native modal (Escape closes it), with a Fullscreen button. Text shows as text, a PDF in the browser's own viewer. */
function Viewer({ media, src, onClose }: { media: Media; src: string; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [text, setText] = useState<string>();
  useEffect(() => { ref.current?.showModal(); }, []);
  useEffect(() => {
    if (!readable(media)) return;
    let on = true;
    // ponytail: a text file over 512 KB shows its first 512 KB; Download has the rest.
    void getBlob(mediaPath(media.sha)).then((b) => b.text()).then((t) => on && setText(t.length > TEXT_MAX ? `${t.slice(0, TEXT_MAX)}\n\n[shortened: download the file for the rest]` : t), () => on && setText('This file could not be read.'));
    return () => { on = false; };
  }, [media]);
  const body = media.kind === 'image' ? <img src={src} alt={media.name} />
    : media.kind === 'audio' ? <audio controls autoPlay src={src} aria-label={media.name} />
    : media.mime === 'video/mp4' ? <video controls autoPlay playsInline src={src} aria-label={media.name} />
    : media.mime === 'application/pdf' ? <iframe src={src} title={media.name} />
    : readable(media) ? <pre>{text ?? 'Loading...'}</pre>
    : <p>No preview for this kind of file.</p>;
  return (
    <dialog ref={ref} className="mviewer" aria-label={media.name} onClose={onClose} onClick={(e) => { if (e.target === ref.current) ref.current?.close(); }}>
      <div className="mviewer-bar">
        <span className="mname">{media.name} <span className="faint">{size(media.size)}</span></span>
        <button onClick={() => void ref.current?.requestFullscreen?.()}>Fullscreen</button>
        <a className="mdl" href={src} download={media.name}>Download</a>
        <button onClick={() => ref.current?.close()}>Close</button>
      </div>
      <div className="mviewer-body">{body}</div>
    </dialog>
  );
}

function One({ media }: { media: Media }) {
  const { src, bad } = useMediaUrl(media.sha);
  const [open, setOpen] = useState(false);
  if (bad) return <span className="chip">{media.name} could not be loaded</span>;
  if (!src) return <span className="chip">{media.name}</span>;
  const expand = <button className="mexpand" aria-label={`Open ${media.name} full size`} title="Open full size" onClick={() => setOpen(true)}>⤢</button>;
  const viewer = open && <Viewer media={media} src={src} onClose={() => setOpen(false)} />;
  if (media.kind === 'image') return <span className="mbox"><button className="mopen" aria-label={`Open ${media.name} full size`} onClick={() => setOpen(true)}><img className="mimg" src={src} alt={media.name} /></button>{viewer}</span>;
  if (media.kind === 'audio') return <audio className="maudio" controls src={src} aria-label={media.name} />;
  if (media.mime === 'video/mp4') return <span className="mbox"><video className="mimg" controls playsInline preload="metadata" src={src} aria-label={media.name} />{expand}{viewer}</span>;
  return <><button className="chip mfile" aria-label={`Open ${media.name} full size`} onClick={() => setOpen(true)}>{media.name} <span className="faint">{size(media.size)}</span></button>{viewer}</>;
}

/** Media of a message, a steer or a tool result: images and video large inline, any file opens full size (text and PDF readable), sound as a player. */
export function MediaList({ media }: { media?: Media[] }) {
  if (!media?.length) return null;
  return <div className="media">{media.map((m, i) => <One key={`${m.sha}${i}`} media={m} />)}</div>;
}
