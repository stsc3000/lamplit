// Minimal zip reader: list the files in an archive, and unpack one of them. Also used by tools/build-shelf.mjs.
export const isZip = (b) => b[0] === 0x50 && b[1] === 0x4b && b[2] === 3 && b[3] === 4;

// base: where b starts in the archive, if it is only the last part of it
export function zipEntries(b, base = 0) {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let end = b.length - 22;
  while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error('not a complete zip file');
  const out = [];
  let o = v.getUint32(end + 16, true) - base;
  if (o < 0) throw new RangeError('the file list starts earlier');
  for (let i = v.getUint16(end + 10, true); i > 0; i--) {
    if (v.getUint32(o, true) !== 0x02014b50) throw new Error('damaged zip file');
    const n = v.getUint16(o + 28, true);
    out.push({ name: new TextDecoder().decode(b.subarray(o + 46, o + 46 + n)), method: v.getUint16(o + 10, true), packed: v.getUint32(o + 20, true), size: v.getUint32(o + 24, true), at: v.getUint32(o + 42, true) });
    o += 46 + n + v.getUint16(o + 30, true) + v.getUint16(o + 32, true);
  }
  return out;
}

export async function unzip(b, e) {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const from = e.at + 30 + v.getUint16(e.at + 26, true) + v.getUint16(e.at + 28, true);
  const raw = b.subarray(from, from + e.packed);
  if (e.method === 0) return raw.slice();
  if (e.method !== 8) throw new Error('unknown compression');
  return new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
}

const STORY = /\.(z[1-8]|zblorb|zlb|ulx|gblorb|glb|blb|blorb|gam|t3|hex|taf)$/i;
export const storiesIn = (entries) => entries.filter((e) => e.size && STORY.test(e.name) && !/(^|\/)(__macosx|\._)/i.test(e.name)).sort((a, b) => b.size - a.size);
const base = (s) => s.toLowerCase().split('/').pop();
// the story file in an archive: the one asked for (never a different one if there are several), otherwise the biggest
export function storyIn(entries, wanted) {
  const all = storiesIn(entries);
  if (!wanted) return all[0] || null;
  return all.find((e) => e.name === wanted) || all.find((e) => base(e.name) === base(wanted)) || (all.length === 1 ? all[0] : null);
}
