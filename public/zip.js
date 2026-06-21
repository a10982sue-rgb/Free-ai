// Minimal store-only (no compression) ZIP writer + download helpers.
// Works fully offline — no CDN. Fine for PNGs (already compressed) and text.
(function (global) {
  const crcTable = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  })();

  function crc32(bytes) {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) c = crcTable[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  const enc = (s) => new TextEncoder().encode(s);
  const toBytes = (d) =>
    typeof d === 'string' ? enc(d) : d instanceof Uint8Array ? d : new Uint8Array(d);

  function u16(v) { return new Uint8Array([v & 0xff, (v >> 8) & 0xff]); }
  function u32(v) { return new Uint8Array([v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, (v >> 24) & 0xff]); }
  function concat(arrs) {
    let len = 0;
    for (const a of arrs) len += a.length;
    const out = new Uint8Array(len);
    let o = 0;
    for (const a of arrs) { out.set(a, o); o += a.length; }
    return out;
  }

  // entries: [{ name, data: string | ArrayBuffer | Uint8Array }]
  function makeZip(entries) {
    const fileChunks = [];
    const central = [];
    let offset = 0;

    for (const e of entries) {
      const nameBytes = enc(e.name);
      const data = toBytes(e.data);
      const crc = crc32(data);

      const local = concat([
        u32(0x04034b50), u16(20), u16(0), u16(0), u16(0), u16(0),
        u32(crc), u32(data.length), u32(data.length),
        u16(nameBytes.length), u16(0), nameBytes, data,
      ]);
      fileChunks.push(local);

      central.push(concat([
        u32(0x02014b50), u16(20), u16(20), u16(0), u16(0), u16(0), u16(0),
        u32(crc), u32(data.length), u32(data.length),
        u16(nameBytes.length), u16(0), u16(0), u16(0), u16(0), u32(0),
        u32(offset), nameBytes,
      ]));
      offset += local.length;
    }

    const centralBytes = concat(central);
    const end = concat([
      u32(0x06054b50), u16(0), u16(0),
      u16(entries.length), u16(entries.length),
      u32(centralBytes.length), u32(offset), u16(0),
    ]);
    return new Blob([...fileChunks, centralBytes, end], { type: 'application/zip' });
  }

  function triggerDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function downloadFile(filename, text) {
    triggerDownload(new Blob([text], { type: 'text/plain;charset=utf-8' }), filename);
  }

  function downloadZip(filename, entries) {
    triggerDownload(makeZip(entries), filename);
  }

  global.makeZip = makeZip;
  global.triggerDownload = triggerDownload;
  global.downloadFile = downloadFile;
  global.downloadZip = downloadZip;
})(window);
