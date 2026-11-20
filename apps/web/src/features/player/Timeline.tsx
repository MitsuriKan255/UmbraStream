import { useState, type CSSProperties } from 'react';
import type { Playback } from '../../../../../packages/shared';
import { useDebouncedValue } from '../../lib/api';
import { clock } from '../../lib/format';

export function Timeline({ length, position, buffered, bufferStart, chapters, preview, seek }: {
  length: number; position: number; buffered: number; bufferStart: number; chapters: Playback['chapters']; preview: string | null; seek: (second: number) => void;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const [failed, setFailed] = useState<number>();
  const time = hover === null ? null : Math.round(hover * length);
  const step = Math.max(15, Math.ceil(length / 72));
  const sample = time === null ? null : Math.floor(time / step) * step;
  const settled = useDebouncedValue(sample, 135);
  const chapter = time === null ? null : chapters.find(item => time >= item.start && time < item.end);
  return <div className="timeline" onPointerLeave={() => setHover(null)} onPointerMove={event => {
    if (event.pointerType !== 'mouse' || !length) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    setHover(ratio);
  }}>
    <span className="buffered" style={{ left: (length ? Math.min(1, bufferStart / length) * 100 : 0) + '%',
      width: (length ? Math.max(0, Math.min(length, buffered) - bufferStart) / length * 100 : 0) + '%' }} />
    {!!length && chapters.filter(item => item.start > 0 && item.start < length).map(item => <i className="chapter-marker" aria-hidden="true"
      key={item.start + '-' + item.title} style={{ left: (item.start / length * 100) + '%' }} />)}
    <input className="seek" aria-label="Posición de reproducción" type="range" min={0} max={length || 1} step={0.1}
      value={Math.min(length || 1, position)} aria-valuetext={clock(position) + ' de ' + clock(length)}
      style={{ '--seek': (length ? position / length * 100 : 0) + '%' } as CSSProperties} onChange={event => seek(Number(event.target.value))} />
    {hover !== null && time !== null && <div className="seek-preview" style={{ '--cursor': hover * 100 + '%' } as CSSProperties}>
      {preview && settled !== null && failed !== settled && <img src={preview + '&second=' + settled} alt="" onError={() => setFailed(settled)} />}
      <span>{chapter && <small>{chapter.title}</small>}<strong>{clock(time)}</strong></span>
    </div>}
  </div>;
}
