import type { ReactNode } from 'react';

const glyphs = {
  home: <><path className="glyph-fill" d="M3 10 12 3l9 7v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="m3 10 9-7 9 7v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path className="glyph-accent" d="M9 21v-7a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v7"/></>,
  explore: <><circle className="glyph-fill" cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="9"/><path className="glyph-accent" d="m15.7 8.3-2.2 5.2-5.2 2.2 2.2-5.2z"/></>,
  collection: <><path d="M4 20V7m16 13 1-1-4-13"/><path className="glyph-fill" d="M8 4h6v16H8z"/><path d="M8 4h6v16H8z"/><path className="glyph-accent" d="M10 8h2m-2 3h2"/></>,
  cinema: <><rect x="3" y="5" width="18" height="14" rx="3" className="glyph-fill"/><rect x="3" y="5" width="18" height="14" rx="3"/><path className="glyph-accent" d="m10 9 5 3-5 3z"/></>,
  list: <><path className="glyph-fill" d="M6 20V6a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v14l-6-4z"/><path d="M6 20V6a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v14l-6-4z"/><path className="glyph-accent" d="M9 9h6"/></>,
  favorite: <><path className="glyph-fill" d="M12 20S3 15 3 8.8C3 4.8 8.2 3 12 7c3.8-4 9-2.2 9 1.8 0 6.2-9 11.2-9 11.2z"/><path d="M12 20S3 15 3 8.8C3 4.8 8.2 3 12 7c3.8-4 9-2.2 9 1.8 0 6.2-9 11.2-9 11.2z"/><path className="glyph-accent" d="M6.5 9.5c0-1 .7-1.6 1.7-1.7"/></>,
  history: <><path className="glyph-fill" d="M4 11a8 8 0 1 1 3 7l-3-2z"/><path d="M4 10a8 8 0 1 1 2 8M4 5v5h5"/><path className="glyph-accent" d="M12 8v4l3 2"/></>,
  search: <><circle className="glyph-fill" cx="10.5" cy="10.5" r="6"/><circle cx="10.5" cy="10.5" r="6"/><path className="glyph-accent" d="m15 15 5 5"/></>,
  admin: <><path d="M4 7h16M4 12h16M4 17h16"/><path className="glyph-fill" d="M7 4h4v6H7zM14 9h4v6h-4zM8 14h4v6H8z"/><path className="glyph-accent" d="M9 5v4m7 1v4m-6 1v4"/></>,
  menu: <><rect className="glyph-fill" x="3" y="3" width="18" height="18" rx="6"/><path d="M7 8h10M7 12h10"/><path className="glyph-accent" d="M7 16h7"/></>,
  play: <><path className="glyph-fill" d="M7 4.9a1.4 1.4 0 0 1 2.2-1.2l11 7.1a1.4 1.4 0 0 1 0 2.4l-11 7.1A1.4 1.4 0 0 1 7 19z"/><path d="m7 5 12 7-12 7z"/></>,
  next: <><path className="glyph-fill" d="M4 5v14l11-7z"/><path d="m4 5 11 7-11 7z"/><path className="glyph-accent" d="M19 5v14"/></>,
  pause: <><rect className="glyph-fill" x="5" y="5" width="5" height="14" rx="1"/><rect className="glyph-fill" x="14" y="5" width="5" height="14" rx="1"/><path d="M8 5v14m8-14v14"/></>,
  arrow: <><path className="glyph-fill" d="M3 10h12l-4-5 9 7-9 7 4-5H3z"/><path className="glyph-accent" d="M4 12h15m-5-5 5 5-5 5"/></>,
} satisfies Record<string, ReactNode>;

export type Glyph = keyof typeof glyphs;
export function NovaIcon({ name, size = 21 }: { name: Glyph; size?: number }) {
  return <svg className="nova-glyph" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" fill="none"
    stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round">{glyphs[name]}</svg>;
}
