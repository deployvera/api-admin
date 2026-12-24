/**
 * Küçük, bağımlılıksız MaxMind DB (.mmdb) okuyucusu. Yalnız ülke aramak için yazıldı (DB-IP Lite Country, GeoLite2-Country).
 * Neden kendi okuyucu: `maxmind`/`mmdb-lib` yeni bir bağımlılık (ve npm audit kapısı yüzeyi) getirirdi; biçim küçük ve sabit
 * (https://maxmind.github.io/MaxMind-DB/), gereken yalnız ikili ağaç yürüyüşü + veri çözücü. Veritabanı dosyası hiçbir zaman
 * indirilmez; işletme dosyayı koyar (bkz. docs/ops/INTERNAL_INSTALL.md).
 */
import net from "node:net";

const METADATA_MARKER = Buffer.from("\xAB\xCD\xEFMaxMind.com", "latin1");
const DATA_SEPARATOR = 16;
const MAX_DEPTH = 16;

export class MmdbError extends Error {}

function decoderFor(buffer, base) {
  // base: veri bölümünün buffer içindeki başlangıcı (işaretçiler buna göre).
  function readSize(size, offset) {
    if (size < 29) return [size, offset];
    if (size === 29) return [29 + buffer[offset], offset + 1];
    if (size === 30) return [285 + buffer.readUInt16BE(offset), offset + 2];
    return [65821 + (buffer.readUIntBE(offset, 3)), offset + 3];
  }

  function decode(offset, depth = 0) {
    if (depth > MAX_DEPTH) throw new MmdbError("mmdb: çok derin veri");
    let control = buffer[offset];
    offset += 1;
    let type = control >> 5;
    if (type === 1) { // işaretçi
      const sizeBits = (control >> 3) & 3;
      const low = control & 7;
      let pointer;
      if (sizeBits === 0) { pointer = (low << 8) | buffer[offset]; offset += 1; }
      else if (sizeBits === 1) { pointer = ((low << 16) | buffer.readUInt16BE(offset)) + 2048; offset += 2; }
      else if (sizeBits === 2) { pointer = ((low << 24) | buffer.readUIntBE(offset, 3)) + 526336; offset += 3; }
      else { pointer = buffer.readUInt32BE(offset); offset += 4; }
      const [value] = decode(base + pointer, depth + 1);
      return [value, offset];
    }
    if (type === 0) { type = 7 + buffer[offset]; offset += 1; }
    let size;
    [size, offset] = readSize(control & 31, offset);
    switch (type) {
      case 2: return [buffer.toString("utf8", offset, offset + size), offset + size];
      case 3: return [buffer.readDoubleBE(offset), offset + 8];
      case 4: return [buffer.subarray(offset, offset + size), offset + size];
      case 5: case 6: case 8: {
        let value = 0;
        for (let i = 0; i < size; i += 1) value = value * 256 + buffer[offset + i];
        if (type === 8 && size === 4 && value >= 2 ** 31) value -= 2 ** 32;
        return [value, offset + size];
      }
      case 9: case 10: {
        let value = 0n;
        for (let i = 0; i < size; i += 1) value = (value << 8n) | BigInt(buffer[offset + i]);
        return [value, offset + size];
      }
      case 7: {
        const map = {};
        for (let i = 0; i < size; i += 1) {
          let key; let value;
          [key, offset] = decode(offset, depth + 1);
          [value, offset] = decode(offset, depth + 1);
          map[key] = value;
        }
        return [map, offset];
      }
      case 11: {
        const array = [];
        for (let i = 0; i < size; i += 1) {
          let value;
          [value, offset] = decode(offset, depth + 1);
          array.push(value);
        }
        return [array, offset];
      }
      case 14: return [size !== 0, offset];
      case 15: return [buffer.readFloatBE(offset), offset + 4];
      default: throw new MmdbError(`mmdb: bilinmeyen tür ${type}`);
    }
  }
  return decode;
}

/** buffer -> { lookup(ip) -> nesne | null, metadata } */
export function openMmdb(buffer) {
  const marker = buffer.lastIndexOf(METADATA_MARKER);
  if (marker < 0) throw new MmdbError("mmdb: üst veri bulunamadı");
  const [meta] = decoderFor(buffer, marker + METADATA_MARKER.length)(marker + METADATA_MARKER.length);
  const nodeCount = Number(meta.node_count);
  const recordSize = Number(meta.record_size);
  const ipVersion = Number(meta.ip_version);
  if (!nodeCount || ![24, 28, 32].includes(recordSize) || ![4, 6].includes(ipVersion)) throw new MmdbError("mmdb: desteklenmeyen biçim");
  const nodeBytes = (recordSize * 2) / 8;
  const treeSize = nodeCount * nodeBytes;
  const dataStart = treeSize + DATA_SEPARATOR;
  if (dataStart > buffer.length) throw new MmdbError("mmdb: bozuk dosya");
  const decode = decoderFor(buffer, dataStart);

  function record(node, side) {
    const o = node * nodeBytes;
    if (recordSize === 24) return buffer.readUIntBE(o + side * 3, 3);
    if (recordSize === 32) return buffer.readUInt32BE(o + side * 4);
    const middle = buffer[o + 3];
    return side === 0
      ? ((middle >> 4) << 24) | buffer.readUIntBE(o, 3)
      : ((middle & 15) << 24) | buffer.readUIntBE(o + 4, 3);
  }

  const ipv4Start = (() => {
    if (ipVersion === 4) return 0;
    let node = 0;
    for (let i = 0; i < 96 && node < nodeCount; i += 1) node = record(node, 0);
    return node;
  })();

  function bitsOf(ip) {
    if (net.isIPv4(ip)) return { bits: ip.split(".").map(Number), v4: true };
    if (net.isIPv6(ip)) {
      // ayrıştırma: "::" genişletme + gömülü IPv4
      let text = ip.toLowerCase();
      const v4Tail = /(\d+\.\d+\.\d+\.\d+)$/.exec(text);
      if (v4Tail) {
        const [a, b, c, d] = v4Tail[1].split(".").map(Number);
        text = `${text.slice(0, -v4Tail[1].length)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
      }
      const [head, tail] = text.split("::");
      const left = head ? head.split(":") : [];
      const right = tail === undefined ? [] : tail ? tail.split(":") : [];
      const groups = tail === undefined ? left : [...left, ...Array(8 - left.length - right.length).fill("0"), ...right];
      const bytes = [];
      for (const group of groups) { const n = parseInt(group, 16); bytes.push(n >> 8, n & 255); }
      return { bits: bytes, v4: false };
    }
    return null;
  }

  function lookup(ip) {
    const parsed = bitsOf(String(ip ?? "").trim().replace(/^::ffff:/i, ""));
    if (!parsed) return null;
    let { bits } = parsed;
    let node;
    if (parsed.v4) {
      node = ipv4Start;
    } else {
      if (ipVersion === 4) return null;
      node = 0;
    }
    const totalBits = bits.length * 8;
    for (let i = 0; i < totalBits && node < nodeCount; i += 1) {
      const bit = (bits[i >> 3] >> (7 - (i & 7))) & 1;
      node = record(node, bit);
    }
    if (node === nodeCount) return null; // veri yok
    if (node < nodeCount) return null;
    const offset = node - nodeCount - DATA_SEPARATOR;
    if (offset < 0) throw new MmdbError("mmdb: bozuk işaretçi");
    return decode(dataStart + offset)[0];
  }

  return { lookup, metadata: meta };
}
