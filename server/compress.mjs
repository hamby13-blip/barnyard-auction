import zlib from 'node:zlib';

const COMPRESSIBLE = /^(text\/|application\/javascript|application\/json|image\/svg\+xml)/;

export function pickEncoding(req) {
  const raw = req.headers['accept-encoding'] || '';
  if (/\bbr\b/.test(raw)) return 'br';
  if (/\bgzip\b/.test(raw)) return 'gzip';
  return null;
}

export function shouldCompress(contentType, byteLength) {
  if (byteLength < 256) return false;
  if (!contentType) return false;
  const base = String(contentType).split(';')[0].trim();
  return COMPRESSIBLE.test(base);
}

export function compressBuffer(body, encoding) {
  if (encoding === 'br') {
    return zlib.brotliCompressSync(body, {
      params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 }
    });
  }
  return zlib.gzipSync(body, { level: 6 });
}