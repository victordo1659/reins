import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Media } from '@reins/core';
import { blobUrl, fileMedia, getBlob, mediaPath } from './api.js';
import { ZoomImage } from './ZoomImage.js';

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

/** The small picture of an image chip (the composer's), else the name. A click opens it full size; the viewer hangs on the body, or the chip's own button rules would reach it. */
export function Thumb({ media }: { media: Media }) {
  const { src } = useMediaUrl(media.sha);
  const [open, setOpen] = useState(false);
  const face = media.kind === 'image' && src ? <img className="mthumb" src={src} alt={media.name} /> : <span className="mname">{media.name} <span className="faint">{size(media.size)}</span></span>;
  if (!src) return face;
  return <><button type="button" className="mopen" aria-label={`Open ${media.name} full size`} onClick={() => setOpen(true)}>{face}</button>{open && createPortal(<Viewer media={media} src={src} onClose={() => setOpen(false)} />, document.body)}</>;
}

/** The window event a shown media's Attach button sends; the composer listens. `detail` is the Media ref. */
export const ATTACH = 'reins-attach';

/** What the composer does with an Attach: the ref, or the words it refuses with. */
export const attachOf = (refused: string | undefined, media: Media): { media: Media } | { error: string } => (refused ? { error: refused } : { media });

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
  const body = media.kind === 'image' ? <ZoomImage src={src} alt={media.name} />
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

/** One media drawn from its object url, large: a click (or the expand button) calls `onOpen`. Save and Attach only when `actions`. No hooks: the caller owns the viewer. */
export function MediaView({ media, src, actions, onOpen }: { media: Media; src: string; actions?: boolean; onOpen?: () => void }) {
  const open = () => onOpen?.();
  const label = `Open ${media.name} full size`;
  const body = media.kind === 'image' ? <span className="mbox"><button className="mopen" aria-label={label} onClick={open}><img className="mimg" src={src} alt={media.name} /></button></span>
    : media.kind === 'audio' ? <audio className="maudio" controls src={src} aria-label={media.name} />
    : media.mime === 'video/mp4' ? <span className="mbox"><video className="mimg" controls playsInline preload="metadata" src={src} aria-label={media.name} /><button className="mexpand" aria-label={label} title="Open full size" onClick={open}>⤢</button></span>
    : <button className="chip mfile" aria-label={label} onClick={open}>{media.name} <span className="faint">{size(media.size)}</span></button>;
  if (!actions) return body;
  return (
    <span className="mshown">
      {body}
      <span className="mactions">
        <a className="chip" href={src} download={media.name}>Save</a>
        <button className="chip" onClick={() => window.dispatchEvent(new CustomEvent(ATTACH, { detail: media }))}>Attach</button>
      </span>
    </span>
  );
}

function One({ media, actions }: { media: Media; actions?: boolean }) {
  const { src, bad } = useMediaUrl(media.sha);
  const [open, setOpen] = useState(false);
  if (bad) return <span className="chip">{media.name} could not be loaded</span>;
  if (!src) return <span className="chip">{media.name}</span>;
  return <><MediaView media={media} src={src} actions={actions} onOpen={() => setOpen(true)} />{open && <Viewer media={media} src={src} onClose={() => setOpen(false)} />}</>;
}

/** A file of the chat's folder that a reply shows by its path. A span: it sits in a paragraph. */
export function FileMedia({ session, path, alt }: { session: string; path: string; alt: string }) {
  const [r, setR] = useState<{ media?: Media; error?: string }>({});
  useEffect(() => {
    let on = true;
    setR({});
    fileMedia(session, path).then((media) => on && setR({ media }), (e: Error) => on && setR({ error: e.message }));
    return () => { on = false; };
  }, [session, path]);
  if (r.media) return <span className="media"><One media={r.media} /></span>;
  return <span className="chip">{alt || path}{r.error && ` could not be shown (${path}). ${r.error}`}</span>;
}

/** Media of a message, a steer or a tool result: images and video large inline, any file opens full size (text and PDF readable), sound as a player. `actions` adds Save and Attach. */
export function MediaList({ media, actions }: { media?: Media[]; actions?: boolean }) {
  if (!media?.length) return null;
  return <div className="media">{media.map((m, i) => <One key={`${m.sha}${i}`} media={m} actions={actions} />)}</div>;
}
