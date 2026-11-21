import sharp from 'sharp';
import { writeFile } from 'node:fs/promises';

const frames = await Promise.all([16, 24, 32, 48, 64, 128, 256].map(async size => ({
  size, data: await sharp('apps/web/public/umbra.svg', { density: 1200 }).resize(size, size).png().toBuffer()
})));
const header = Buffer.alloc(6 + 16 * frames.length);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(frames.length, 4);
let offset = header.length;
for (const [index, frame] of frames.entries()) {
  const start = 6 + index * 16;
  header[start] = header[start + 1] = frame.size === 256 ? 0 : frame.size;
  header.writeUInt16LE(1, start + 4);
  header.writeUInt16LE(32, start + 6);
  header.writeUInt32LE(frame.data.length, start + 8);
  header.writeUInt32LE(offset, start + 12);
  offset += frame.data.length;
}
await writeFile('apps/windows/UmbraStream.ico', Buffer.concat([header, ...frames.map(frame => frame.data)]));
