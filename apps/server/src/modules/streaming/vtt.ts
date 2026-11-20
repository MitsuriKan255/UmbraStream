function seconds(value: string) {
  return value.split(':').reduce((total, token) => total * 60 + Number(token), 0);
}

function timestamp(value: number) {
  const millis = Math.max(0, Math.round(value * 1000));
  const part = (number: number) => String(number).padStart(2, '0');
  return part(Math.floor(millis / 3_600_000)) + ':' + part(Math.floor(millis / 60_000) % 60) + ':' +
    part(Math.floor(millis / 1000) % 60) + '.' + String(millis % 1000).padStart(3, '0');
}

export function shiftVtt(value: string, offset: number) {
  return value.replace(/\r\n/g, '\n').split(/\n{2,}/).flatMap(block => {
    const cue = /^((?:\d+:)?\d{2}:\d{2}\.\d{3})\s+-->\s+((?:\d+:)?\d{2}:\d{2}\.\d{3})(.*)$/m.exec(block);
    if (!cue) return [block];
    const end = seconds(cue[2]) - offset;
    if (end <= 0) return [];
    const body = block.replace(cue[0], timestamp(seconds(cue[1]) - offset) + ' --> ' + timestamp(end) + cue[3]);
    return [body.replace(/<((?:\d+:)?\d{2}:\d{2}\.\d{3})>/g, (_, time: string) => '<' + timestamp(seconds(time) - offset) + '>')];
  }).join('\n\n');
}
