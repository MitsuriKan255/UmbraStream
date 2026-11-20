import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useLocation, useNavigationType } from 'react-router-dom';
import type { Media } from '../../../../../packages/shared';
import { Poster } from '../../components/ui';

const scrollPositions = new Map<string, number>();
const overscan = 2;
const virtualThreshold = 80;
type Window = { columns: number; first: number; last: number; stride: number; gap: number };

export function CatalogGrid({ items }: { items: Media[] }) {
  const location = useLocation();
  const navigation = useNavigationType();
  const path = location.pathname + location.search;
  const root = useRef<HTMLDivElement>(null);
  const [layout, setLayout] = useState<Window>();
  const pendingFocus = useRef<number | undefined>(undefined);
  const virtual = items.length > virtualThreshold;

  useLayoutEffect(() => {
    const element = root.current!;
    let frame = 0;
    let restoreFrame = 0;
    const restore = navigation === 'POP' || location.state?.restoreCatalog === true ? scrollPositions.get(path) : undefined;
    function measure() {
      if (!virtual) return;
      const sample = element.querySelector<HTMLElement>('.poster');
      if (!sample) return;
      const style = getComputedStyle(element);
      const columns = Math.max(1, style.gridTemplateColumns.split(' ').filter(Boolean).length);
      const gap = Number.parseFloat(style.rowGap) || 0;
      const stride = Number.parseFloat(getComputedStyle(sample).height) + gap;
      if (!Number.isFinite(stride) || stride <= 0) return;
      const rows = Math.ceil(items.length / columns);
      const top = element.getBoundingClientRect().top;
      const target = Math.min(rows - 1, Math.max(0, Math.floor(-top / stride)));
      const first = Math.max(0, target - overscan);
      const last = Math.min(rows, Math.max(first + 1, Math.ceil((window.innerHeight - top) / stride) + overscan));
      setLayout(current => current?.columns === columns && current.first === first && current.last === last &&
        current.stride === stride && current.gap === gap ? current : { columns, first, last, stride, gap });
    }
    function schedule() {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        measure();
      });
    }
    function remember() {
      scrollPositions.delete(path);
      scrollPositions.set(path, window.scrollY);
      if (scrollPositions.size > 40) scrollPositions.delete(scrollPositions.keys().next().value!);
      schedule();
    }
    const observer = new ResizeObserver(schedule);
    observer.observe(element);
    window.addEventListener('scroll', remember, { passive: true });
    window.addEventListener('resize', schedule);
    measure();
    if (restore !== undefined) restoreFrame = requestAnimationFrame(() => {
      window.scrollTo({ top: restore, behavior: 'instant' });
      measure();
    });
    return () => {
      observer.disconnect();
      window.removeEventListener('scroll', remember);
      window.removeEventListener('resize', schedule);
      cancelAnimationFrame(frame);
      cancelAnimationFrame(restoreFrame);
    };
  }, [items.length, virtual, path, navigation, location.key]);

  useEffect(() => {
    if (pendingFocus.current === undefined) return;
    const item = root.current?.querySelector<HTMLElement>('[data-catalog-index="' + pendingFocus.current + '"]');
    if (item) {
      item.focus({ preventScroll: true });
      pendingFocus.current = undefined;
    }
  }, [layout]);

  const windowed = virtual && layout;
  const start = windowed ? layout.first * layout.columns : 0;
  const end = windowed ? layout.last * layout.columns : virtual ? 24 : items.length;
  const spacer = (rows: number) => windowed && rows > 0
    ? <div className="catalog-spacer" aria-hidden="true" style={{ height: rows * layout.stride - layout.gap }} /> : null;

  return <div className="card-grid catalog-grid" ref={root} onKeyDown={event => {
    if (!windowed || event.altKey || event.ctrlKey || event.metaKey) return;
    const link = (event.target as HTMLElement).closest<HTMLElement>('[data-catalog-index]');
    if (!link) return;
    const direction = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -layout.columns, ArrowDown: layout.columns }[event.key];
    if (!direction) return;
    const index = Number(link.dataset.catalogIndex) + direction;
    if (index < 0 || index >= items.length) return;
    event.preventDefault();
    const next = root.current?.querySelector<HTMLElement>('[data-catalog-index="' + index + '"]');
    if (next) { next.focus(); return; }
    pendingFocus.current = index;
    const top = root.current!.getBoundingClientRect().top + window.scrollY;
    window.scrollTo({ top: top + Math.floor(index / layout.columns) * layout.stride - 120, behavior: 'instant' });
  }}>
    {spacer(layout?.first ?? 0)}
    {items.slice(start, end).map((item, index) => <Poster key={item.id} item={item} catalogPath={path} catalogIndex={start + index} />)}
    {spacer(windowed ? Math.ceil(items.length / layout.columns) - layout.last : 0)}
  </div>;
}
