// Reads a .zip with what the browser has: the list at its end, then each file (stored or deflated).
const MAX_UNPACKED = 5 * 1024 * 1024;

export async function unzip(buffer) {
  const view = new DataView(buffer);
  let end = buffer.byteLength - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error('Not a zip file');
  const files = {};
  let total = 0;
  let at = view.getUint32(end + 16, true);
  for (let n = view.getUint16(end + 10, true); n > 0; n--) {
    if (view.getUint32(at, true) !== 0x02014b50) throw new Error('Damaged zip file');
    const method = view.getUint16(at + 10, true);
    const size = view.getUint32(at + 20, true);
    const nameLength = view.getUint16(at + 28, true);
    const local = view.getUint32(at + 42, true);
    const name = new TextDecoder().decode(new Uint8Array(buffer, at + 46, nameLength)).replaceAll('\\', '/');
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
    if (name.endsWith('/')) continue;
    if (method !== 0 && method !== 8) throw new Error(`Cannot unpack ${name}`);
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const packed = new Blob([new Uint8Array(buffer, start, size)]).stream();
    const reader = (method ? packed.pipeThrough(new DecompressionStream('deflate-raw')) : packed).getReader();
    const chunks = [];
    for (let part = await reader.read(); !part.done; part = await reader.read()) {
      // Counted while unpacking: the sizes a zip claims cannot be trusted.
      total += part.value.length;
      if (total > MAX_UNPACKED) throw new Error('The zip file is too big (5 MB unpacked at most)');
      chunks.push(part.value);
    }
    files[name] = new Uint8Array(await new Blob(chunks).arrayBuffer());
  }
  return files;
}
