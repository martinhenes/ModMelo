/*
  A ZIP file without compression (method 0, "stored"), for the web version's stem export: one
  download instead of dozens. The audio files are compressed already (FLAC, MP3…) or would
  barely shrink (WAV of music), so storing is enough. Names are UTF-8 (flag bit 11).

    const zip = createZip();
    zip.add('song/song_full.flac', bytes);   // Uint8Array
    const blob = zip.finish();                // application/zip
*/

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// MS-DOS time and date of a JavaScript Date
function dosTime(d) {
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
  const date = ((Math.max(1980, d.getFullYear()) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  return [time, date];
}

export function createZip() {
  const parts = [];
  const central = [];
  let offset = 0;
  const [time, date] = dosTime(new Date());
  const enc = new TextEncoder();

  return {
    add(name, bytes) {
      const nameBytes = enc.encode(name);
      const crc = crc32(bytes);
      const size = bytes.length;
      const head = new DataView(new ArrayBuffer(30));
      head.setUint32(0, 0x04034b50, true); // local file header
      head.setUint16(4, 20, true); // version needed
      head.setUint16(6, 0x0800, true); // UTF-8 names
      head.setUint16(8, 0, true); // stored
      head.setUint16(10, time, true);
      head.setUint16(12, date, true);
      head.setUint32(14, crc, true);
      head.setUint32(18, size, true);
      head.setUint32(22, size, true);
      head.setUint16(26, nameBytes.length, true);
      head.setUint16(28, 0, true);
      parts.push(new Uint8Array(head.buffer), nameBytes, bytes);
      central.push({ nameBytes, crc, size, offset });
      offset += 30 + nameBytes.length + size;
    },

    finish() {
      const start = offset;
      let size = 0;
      for (const e of central) {
        const h = new DataView(new ArrayBuffer(46));
        h.setUint32(0, 0x02014b50, true); // central directory header
        h.setUint16(4, 20, true); // made by
        h.setUint16(6, 20, true); // version needed
        h.setUint16(8, 0x0800, true);
        h.setUint16(10, 0, true);
        h.setUint16(12, time, true);
        h.setUint16(14, date, true);
        h.setUint32(16, e.crc, true);
        h.setUint32(20, e.size, true);
        h.setUint32(24, e.size, true);
        h.setUint16(28, e.nameBytes.length, true);
        h.setUint32(42, e.offset, true);
        parts.push(new Uint8Array(h.buffer), e.nameBytes);
        size += 46 + e.nameBytes.length;
      }
      const end = new DataView(new ArrayBuffer(22));
      end.setUint32(0, 0x06054b50, true); // end of central directory
      end.setUint16(8, central.length, true);
      end.setUint16(10, central.length, true);
      end.setUint32(12, size, true);
      end.setUint32(16, start, true);
      parts.push(new Uint8Array(end.buffer));
      return new Blob(parts, { type: 'application/zip' });
    }
  };
}
