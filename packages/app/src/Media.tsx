import { useEffect, useState } from 'react';
import type { Media } from '@reins/core';
import { blobUrl, mediaPath } from './api.js';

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

function One({ media }: { media: Media }) {
  const { src, bad } = useMediaUrl(media.sha);
  if (bad) return <span className="chip">{media.name} could not be loaded</span>;
  if (!src) return <span className="chip">{media.name}</span>;
  if (media.kind === 'image') return <a href={src} target="_blank" rel="noopener noreferrer"><img className="mimg" src={src} alt={media.name} /></a>;
  if (media.kind === 'audio') return <audio className="maudio" controls src={src} aria-label={media.name} />;
  if (media.mime === 'video/mp4') return <video className="mimg" controls playsInline preload="metadata" src={src} aria-label={media.name} />;
  return <a className="chip mfile" href={src} target="_blank" rel="noopener noreferrer">{media.name} <span className="faint">{size(media.size)}</span></a>;
}

/** Media of a message, a steer or a tool result: images inline (a click opens the full size), sound as a player, anything else as a chip that opens. */
export function MediaList({ media }: { media?: Media[] }) {
  if (!media?.length) return null;
  return <div className="media">{media.map((m, i) => <One key={`${m.sha}${i}`} media={m} />)}</div>;
}