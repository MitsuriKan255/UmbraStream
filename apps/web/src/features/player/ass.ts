import JASSUB from 'jassub';

export function mountAss(video: HTMLVideoElement, subUrl: string, fonts: string[], timeOffset = 0) {
  return new JASSUB({
    video, subUrl: new URL(subUrl, location.origin).href,
    fonts: fonts.map(url => new URL(url, location.origin).href),
    timeOffset, queryFonts: false, maxRenderHeight: 1440
  });
}
