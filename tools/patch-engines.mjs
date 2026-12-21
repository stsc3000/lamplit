// Adds snapshot/restore to the emglken engines in www/engines, for autosave. Run it again after updating them:
//   node tools/patch-engines.mjs
// While an engine waits for input, Asyncify has unwound its call stack into linear memory, so that memory is the
// complete state of the running game. A snapshot only fits the exact .wasm that made it, hence the engine id.
// After a change here or in the engines, also raise CACHE in www/sw.js: engines are cached for good.
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';

const dir = new URL('../www/engines/', import.meta.url);
const ORIGINAL = `var _emglken_get_glkote_event = function emglken_get_glkote_event(buffer) {
  return Asyncify.handleAsync(async () => {
    if (!glkote_event_data) {
      await new Promise(resolve => {
        glkote_event_ready = resolve;
      });
    }
    writeBufferJSON(buffer, glkote_event_data);
    glkote_event_data = null;
  });
};
`;
const START = '// lamplit: begin snapshot patch (tools/patch-engines.mjs)\n', END = '// lamplit: end snapshot patch\n';
const patch = (id) => `${START}var lamplitBuffer = 0, lamplitWaiting = false;
var lamplitStack = () => stackAlloc(0); // reads the stack pointer; not every engine exports a getter
Module.lamplitEngine = "${id}";
// the state of the game, or null while it is running
Module.lamplitSnapshot = () => {
  if (!lamplitWaiting || Asyncify.state !== Asyncify.State.Normal || !Asyncify.currData) return null;
  return { mem: HEAPU8.slice(), buffer: lamplitBuffer, data: Asyncify.currData, sp: lamplitStack() };
};
// puts a snapshot into a freshly started game that waits for its first input; false if it doesn't fit
Module.lamplitRestore = snap => {
  if (!lamplitWaiting || Asyncify.state !== Asyncify.State.Normal) return false;
  if (!Asyncify.callStackIdToFunc.has(new DataView(snap.mem.buffer, snap.mem.byteOffset).getInt32(snap.data + 8, true))) return false;
  var missing = snap.mem.length - wasmMemory.buffer.byteLength;
  if (missing > 0) wasmMemory.grow(missing / 65536);
  updateMemoryViews();
  HEAPU8.set(snap.mem);
  HEAPU8.fill(0, snap.mem.length);
  stackAlloc(lamplitStack() - snap.sp); // sets the stack pointer: unwinding leaves it where the game was waiting, which differs from place to place
  lamplitBuffer = snap.buffer;
  Asyncify.currData = snap.data;
  return true;
};
var _emglken_get_glkote_event = function emglken_get_glkote_event(buffer) {
  lamplitBuffer = buffer;
  return Asyncify.handleAsync(async () => {
    if (!glkote_event_data) {
      lamplitWaiting = true;
      setTimeout(() => Module.lamplitIdle && Module.lamplitIdle());
      await new Promise(resolve => {
        glkote_event_ready = resolve;
      });
      lamplitWaiting = false;
    }
    writeBufferJSON(lamplitBuffer, glkote_event_data);
    glkote_event_data = null;
  });
};
${END}`;

for (const name of readdirSync(dir).filter((n) => n.endsWith('.js'))) {
  const file = new URL(name, dir), id = createHash('sha256').update(readFileSync(new URL(name.replace(/js$/, 'wasm'), dir))).digest('hex').slice(0, 16);
  let s = readFileSync(file, 'utf8');
  const a = s.indexOf(START), b = s.indexOf(END);
  if (a >= 0 && b > a) s = s.slice(0, a) + ORIGINAL + s.slice(b + END.length);
  if (s.split(ORIGINAL).length !== 2) { console.error(name + ': the wait function has changed, not patched'); process.exitCode = 1; continue; }
  writeFileSync(file, s.replace(ORIGINAL, () => patch(id)));
  console.log(name + ' patched, engine ' + id);
}
