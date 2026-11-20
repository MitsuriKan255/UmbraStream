export type Chapter = { start: number; end: number; title: string; intro: boolean; segment?: 'intro' | 'recap' | 'credits' };
export type Font = { index: number; extension: string };
export type PlaybackExtras = { chapters: Chapter[]; fonts: Font[]; styled: number[]; forced: number[] };

export type ProbeRecord = {
  chapters?: { start_time?: string; end_time?: string; tags?: Record<string, string> }[];
  streams?: { index: number; codec_type?: string; codec_name?: string; extradata_size?: number; tags?: Record<string, string>; disposition?: { forced?: number } }[];
};

export function parseExtras(result: ProbeRecord): PlaybackExtras {
  const chapters = (result.chapters ?? []).slice(0, 300).flatMap((row, index) => {
    const start = Number(row.start_time);
    const end = Number(row.end_time);
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start) return [];
    const title = (row.tags?.title ?? row.tags?.TITLE ?? '').trim().slice(0, 100) || 'Capítulo ' + (index + 1);
    const intro = /^(?:intro(?:ducción|duction)?|opening|op|apertura|オープニング)(?=$|[^\p{L}\p{N}])/iu.test(title);
    const segment: Chapter['segment'] = intro ? 'intro' : /^(?:recap|previously|resumen)(?=$|[^\p{L}\p{N}])/iu.test(title) ? 'recap'
      : /^(?:credits|end credits|outro|ending|ed|créditos)(?=$|[^\p{L}\p{N}])/iu.test(title) ? 'credits' : undefined;
    return [{ start, end, title, intro, segment }];
  }).sort((a, b) => a.start - b.start);
  const streams = result.streams ?? [];
  const fonts = streams.filter(row => row.codec_type === 'attachment' && Number.isInteger(row.index) &&
      (row.extradata_size === undefined || row.extradata_size > 0 && row.extradata_size <= 4 * 1024 * 1024))
    .flatMap(row => {
      const extension = /\.(ttf|otf|woff2?)$/i.exec(row.tags?.filename ?? '')?.[1]?.toLowerCase();
      return extension ? [{ index: row.index, extension }] : [];
    }).slice(0, 12);
  const styled = streams.filter(row => row.codec_type === 'subtitle' && ['ass', 'ssa'].includes(row.codec_name ?? '')).map(row => row.index);
  const forced = streams.filter(row => row.codec_type === 'subtitle' && row.disposition?.forced).map(row => row.index);
  return { chapters, fonts, styled, forced };
}
