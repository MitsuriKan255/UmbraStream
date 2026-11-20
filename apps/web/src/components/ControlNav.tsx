import { useLayoutEffect, useRef, type ReactNode } from 'react';

export function ControlNav({ label, children }: { label: string; children: ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const nav = ref.current;
    const active = nav?.querySelector('[aria-current="page"]');
    if (!nav || !active || nav.scrollWidth <= nav.clientWidth) return;
    const bounds = nav.getBoundingClientRect();
    const link = active.getBoundingClientRect();
    nav.scrollLeft += link.right > bounds.right ? link.right - bounds.right + 6 : Math.min(0, link.left - bounds.left - 6);
  }, []);
  return <nav ref={ref} className="control-nav" aria-label={label}>{children}</nav>;
}
