const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { UPLOADS_DIR, CMS_UPLOADS_DIR, MAX_UPLOAD_BYTES } = require('../config');
const { readRawBody, getClientIp } = require('../utils/http');
const { logSecurityEvent } = require('../utils/securityLog');

const MAX_IMAGE_DIMENSION = 8192;
const MAX_IMAGE_PIXELS = 36_000_000;
const MAX_UPLOADS_PER_DIR = 500;
const MAX_UPLOAD_DIR_BYTES = 500 * 1024 * 1024;
const ALLOWED_MIME_RE = /^image\/(jpeg|jpg|png|webp)$/i;
const ALLOWED_FILENAME_RE = /\.(jpe?g|png|webp)$/i;
const DANGEROUS_EXT_RE = /\.(html?|svg|jsx?|mjs|cjs|php\d*|phtml|sh|bash|bat|cmd|exe|dll|ps1|py|pl|rb|asp|aspx|jsp)(?:\.|$)/i;

function isValidDimensions(width, height) {
  return (
    Number.isInteger(width) &&
    Number.isInteger(height) &&
    width >= 1 &&
    height >= 1 &&
    width <= MAX_IMAGE_DIMENSION &&
    height <= MAX_IMAGE_DIMENSION &&
    width * height <= MAX_IMAGE_PIXELS
  );
}

function inspectPng(buf) {
  if (buf.length < 33) return null;
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  for (let i = 0; i < 8; i++) {
    if (buf[i] !== sig[i]) return null;
  }
  if (buf.readUInt32BE(8) !== 13 || buf.subarray(12, 16).toString('ascii') !== 'IHDR') {
    return null;
  }
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  const bitDepth = buf[24];
  const colorType = buf[25];
  if (![1, 2, 4, 8, 16].includes(bitDepth) || ![0, 2, 3, 4, 6].includes(colorType)) {
    return null;
  }
  if (!isValidDimensions(width, height)) return null;

  // Walk PNG chunks cleanly to verify structural integrity (IDAT + IEND present)
  let offset = 8;
  let hasIdat = false;
  let hasIend = false;
  while (offset + 12 <= buf.length) {
    const chunkLen = buf.readUInt32BE(offset);
    if (offset + 12 + chunkLen > buf.length) return null;
    const chunkType = buf.subarray(offset + 4, offset + 8).toString('ascii');
    if (chunkType === 'IDAT') hasIdat = true;
    if (chunkType === 'IEND') {
      if (chunkLen !== 0 || buf.length - (offset + 12) > 64) return null;
      hasIend = true;
      break;
    }
    offset += 12 + chunkLen;
  }
  if (!hasIdat || !hasIend) return null;
  return { ext: '.png', mime: 'image/png', width, height };
}

function inspectJpeg(buf) {
  if (buf.length < 24 || buf[0] !== 0xff || buf[1] !== 0xd8 || buf[2] !== 0xff) return null;

  const sofMarkers = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);
  let width = 0;
  let height = 0;
  let sawSos = false;
  let offset = 2;

  while (offset + 4 <= buf.length) {
    if (buf[offset] !== 0xff) break;
    while (offset < buf.length && buf[offset] === 0xff) offset++;
    if (offset >= buf.length) break;
    const marker = buf[offset++];
    if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (marker === 0xd9) break; // EOI
    if (marker === 0xda) {
      sawSos = true;
      break; // SOS (entropy scan data follows)
    }
    if (offset + 2 > buf.length) return null;
    const segLen = buf.readUInt16BE(offset);
    if (segLen < 2 || offset + segLen > buf.length) return null;

    if (sofMarkers.has(marker) && segLen >= 7 && offset + 7 <= buf.length) {
      height = buf.readUInt16BE(offset + 3);
      width = buf.readUInt16BE(offset + 5);
    }
    offset += segLen;
  }

  if (!sawSos || !isValidDimensions(width, height)) return null;
  // Require EOI marker (FF D9) near the end of the stream (allow small trailing padding)
  const searchFrom = Math.max(offset, buf.length - 64);
  if (buf.indexOf(Buffer.from([0xff, 0xd9]), searchFrom) === -1) return null;

  return { ext: '.jpg', mime: 'image/jpeg', width, height };
}

function inspectWebp(buf) {
  if (buf.length < 26) return null;
  if (buf.subarray(0, 4).toString('ascii') !== 'RIFF' || buf.subarray(8, 12).toString('ascii') !== 'WEBP') {
    return null;
  }
  const riffSize = buf.readUInt32LE(4);
  if (riffSize < 14 || riffSize + 8 > buf.length || riffSize + 9 < buf.length) {
    return null;
  }

  const endLimit = Math.min(buf.length, riffSize + 8);
  let offset = 12;
  let width = 0;
  let height = 0;
  let vp8xWidth = 0;
  let vp8xHeight = 0;
  let hasVp8x = false;
  let hasBitstream = false;
  let hasAnimFrame = false;

  while (offset + 8 <= endLimit) {
    const chunkId = buf.subarray(offset, offset + 4).toString('ascii');
    const chunkSize = buf.readUInt32LE(offset + 4);
    const dataOffset = offset + 8;
    if (dataOffset + chunkSize > endLimit) return null;

    if (chunkId === 'VP8 ') {
      if (chunkSize < 10) return null;
      if (buf[dataOffset + 3] !== 0x9d || buf[dataOffset + 4] !== 0x01 || buf[dataOffset + 5] !== 0x2a) {
        return null;
      }
      width = buf.readUInt16LE(dataOffset + 6) & 0x3fff;
      height = buf.readUInt16LE(dataOffset + 8) & 0x3fff;
      hasBitstream = true;
    } else if (chunkId === 'VP8L') {
      if (chunkSize < 5 || buf[dataOffset] !== 0x2f) return null;
      const bits = buf.readUInt32LE(dataOffset + 1);
      width = (bits & 0x3fff) + 1;
      height = ((bits >> 14) & 0x3fff) + 1;
      hasBitstream = true;
    } else if (chunkId === 'VP8X') {
      if (chunkSize !== 10) return null;
      vp8xWidth = 1 + (buf[dataOffset + 4] | (buf[dataOffset + 5] << 8) | (buf[dataOffset + 6] << 16));
      vp8xHeight = 1 + (buf[dataOffset + 7] | (buf[dataOffset + 8] << 8) | (buf[dataOffset + 9] << 16));
      hasVp8x = true;
    } else if (chunkId === 'ANMF') {
      if (chunkSize < 16) return null;
      hasAnimFrame = true;
    }

    offset = dataOffset + chunkSize + (chunkSize & 1);
  }

  // Must end cleanly at RIFF boundary and contain actual image bitstream (not just a VP8X header)
  if (offset > endLimit) return null;
  if (!hasBitstream && !(hasVp8x && hasAnimFrame)) return null;

  const finalW = hasVp8x ? vp8xWidth : width;
  const finalH = hasVp8x ? vp8xHeight : height;
  if (!isValidDimensions(finalW, finalH)) return null;
  if (hasBitstream && !isValidDimensions(width, height)) return null;

  return { ext: '.webp', mime: 'image/webp', width: finalW, height: finalH };
}

function stripJpegMetadata(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 24 || buf[0] !== 0xff || buf[1] !== 0xd8) return buf;
  const chunks = [Buffer.from([0xff, 0xd8])];
  let offset = 2;

  while (offset + 2 <= buf.length) {
    if (buf[offset] !== 0xff) return buf;
    const markerStart = offset;
    while (offset < buf.length && buf[offset] === 0xff) offset++;
    if (offset >= buf.length) break;
    const marker = buf[offset++];

    if (marker === 0xda) {
      // SOS and remainder of bitstream through EOI
      chunks.push(buf.subarray(markerStart));
      break;
    }
    if (marker === 0xd9) {
      chunks.push(Buffer.from([0xff, 0xd9]));
      break;
    }
    if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      chunks.push(buf.subarray(markerStart, offset));
      continue;
    }
    if (offset + 2 > buf.length) return buf;
    const segLen = buf.readUInt16BE(offset);
    if (segLen < 2 || offset + segLen > buf.length) return buf;
    const segEnd = offset + segLen;

    // Strip APP1..APP15 (EXIF/GPS/XMP/IPTC/ICC profiles other than JFIF APP0) and COM comments
    const isStrippableMeta = (marker >= 0xe1 && marker <= 0xef) || marker === 0xfe;
    if (!isStrippableMeta) {
      chunks.push(buf.subarray(markerStart, segEnd));
    }
    offset = segEnd;
  }

  return Buffer.concat(chunks);
}

function checkDirectoryQuota(targetDir, incomingBytes) {
  if (!fs.existsSync(targetDir)) return;
  let fileCount = 0;
  let totalBytes = 0;
  for (const name of fs.readdirSync(targetDir)) {
    if (name === '.gitkeep' || name.startsWith('.')) continue;
    const full = path.join(targetDir, name);
    try {
      const st = fs.statSync(full);
      if (st.isFile()) {
        fileCount += 1;
        totalBytes += st.size;
      }
    } catch {
      // Ignore concurrent deletion
    }
  }
  if (fileCount >= MAX_UPLOADS_PER_DIR || totalBytes + incomingBytes > MAX_UPLOAD_DIR_BYTES) {
    const err = new Error('Quota de stockage des images atteint. Supprimez d’anciens fichiers avant de téléverser.');
    err.statusCode = 507;
    throw err;
  }
}

function detectImageType(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 20) return null;
  return inspectJpeg(buf) || inspectPng(buf) || inspectWebp(buf);
}

function parseMultipartFile(rawBuffer, contentType) {
  const match = /boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(contentType || '');
  if (!match) return null;
  const boundary = match[1] || match[2];
  const boundaryBuf = Buffer.from(`--${boundary}`, 'latin1');

  let start = rawBuffer.indexOf(boundaryBuf);
  if (start === -1) return null;

  while (start !== -1) {
    start += boundaryBuf.length;
    if (rawBuffer[start] === 0x2d && rawBuffer[start + 1] === 0x2d) break;
    if (rawBuffer[start] === 0x0d && rawBuffer[start + 1] === 0x0a) start += 2;

    const headerEnd = rawBuffer.indexOf(Buffer.from('\r\n\r\n'), start);
    if (headerEnd === -1) break;

    const headersStr = rawBuffer.subarray(start, headerEnd).toString('utf8');
    const bodyStart = headerEnd + 4;
    const nextBoundary = rawBuffer.indexOf(boundaryBuf, bodyStart);
    if (nextBoundary === -1) break;

    let bodyEnd = nextBoundary;
    if (rawBuffer[bodyEnd - 2] === 0x0d && rawBuffer[bodyEnd - 1] === 0x0a) {
      bodyEnd -= 2;
    }

    const fnMatch = /filename="([^"]*)"/i.exec(headersStr);
    if (fnMatch) {
      const mimeMatch = /Content-Type:\s*([^\r\n;]+)/i.exec(headersStr);
      return {
        buffer: rawBuffer.subarray(bodyStart, bodyEnd),
        filename: path.basename(fnMatch[1] || ''),
        declaredMime: mimeMatch ? mimeMatch[1].trim().toLowerCase() : '',
      };
    }

    start = nextBoundary;
  }
  return null;
}

async function saveImageUpload(req, targetDir, urlPrefix) {
  const contentType = String(req.headers['content-type'] || '');
  const rawBuffer = await readRawBody(req, MAX_UPLOAD_BYTES + 64 * 1024);

  let fileBuffer = null;
  let originalFilename = '';
  let declaredMime = '';

  if (contentType.toLowerCase().includes('multipart/form-data')) {
    const parsed = parseMultipartFile(rawBuffer, contentType);
    if (parsed) {
      fileBuffer = parsed.buffer;
      originalFilename = parsed.filename;
      declaredMime = parsed.declaredMime;
    }
  } else if (ALLOWED_MIME_RE.test(contentType.split(';')[0].trim())) {
    fileBuffer = rawBuffer;
    declaredMime = contentType.split(';')[0].trim().toLowerCase();
  } else {
    const err = new Error('Format de requête invalide pour l’envoi d’image.');
    err.statusCode = 400;
    throw err;
  }

  if (!fileBuffer || fileBuffer.length === 0) {
    const err = new Error('Aucun fichier image reçu.');
    err.statusCode = 400;
    throw err;
  }

  if (fileBuffer.length > MAX_UPLOAD_BYTES) {
    logSecurityEvent('UPLOAD_TOO_LARGE', { ip: getClientIp(req), bytes: fileBuffer.length });
    const err = new Error('L’image dépasse la taille maximale autorisée (5 Mo).');
    err.statusCode = 413;
    throw err;
  }

  if (declaredMime && !ALLOWED_MIME_RE.test(declaredMime)) {
    logSecurityEvent('UPLOAD_BAD_MIME', { ip: getClientIp(req), declaredMime });
    const err = new Error('Type MIME refusé. Formats acceptés : JPG, PNG, WebP.');
    err.statusCode = 400;
    throw err;
  }

  if (originalFilename && (DANGEROUS_EXT_RE.test(originalFilename) || !ALLOWED_FILENAME_RE.test(originalFilename))) {
    logSecurityEvent('UPLOAD_BAD_FILENAME', { ip: getClientIp(req) });
    const err = new Error('Extension de fichier refusée. Extensions autorisées : .jpg, .jpeg, .png, .webp.');
    err.statusCode = 400;
    throw err;
  }

  const detected = detectImageType(fileBuffer);
  if (!detected) {
    logSecurityEvent('UPLOAD_INVALID_CONTENT', { ip: getClientIp(req), bytes: fileBuffer.length });
    const err = new Error('Fichier image invalide, corrompu ou dimensions hors limites (max 8192×8192 px).');
    err.statusCode = 400;
    throw err;
  }

  let finalBuffer = fileBuffer;
  let finalInfo = detected;
  if (detected.mime === 'image/jpeg') {
    const stripped = stripJpegMetadata(fileBuffer);
    const rechecked = inspectJpeg(stripped);
    if (rechecked) {
      finalBuffer = stripped;
      finalInfo = rechecked;
    }
  }

  fs.mkdirSync(targetDir, { recursive: true });
  checkDirectoryQuota(targetDir, finalBuffer.length);
  const filename = `${crypto.randomBytes(16).toString('hex')}${finalInfo.ext}`;
  const destPath = path.resolve(targetDir, filename);

  if (!destPath.startsWith(path.resolve(targetDir) + path.sep)) {
    const err = new Error('Chemin de destination invalide.');
    err.statusCode = 400;
    throw err;
  }

  fs.writeFileSync(destPath, finalBuffer, { mode: 0o644 });
  return {
    url: `${urlPrefix}/${filename}`,
    mime: finalInfo.mime,
    width: finalInfo.width,
    height: finalInfo.height,
    size: finalBuffer.length,
  };
}

async function handleProductImageUpload(req) {
  return saveImageUpload(req, UPLOADS_DIR, '/uploads/products');
}

async function handleCmsImageUpload(req) {
  return saveImageUpload(req, CMS_UPLOADS_DIR, '/uploads/cms');
}

function deleteUnusedCmsUpload(db, imageUrl) {
  const url = String(imageUrl || '').trim();
  const match = /^\/uploads\/cms\/([a-f0-9]{16,64}\.(?:jpg|png|webp))$/.exec(url);
  if (!match) return false;

  const refSite = db.prepare('SELECT COUNT(*) AS cnt FROM site_images WHERE image_url = ?').get(url).cnt;
  const refPromo = db.prepare('SELECT COUNT(*) AS cnt FROM promo_banners WHERE image_url = ?').get(url).cnt;
  if (refSite > 0 || refPromo > 0) return false;

  const target = path.resolve(CMS_UPLOADS_DIR, match[1]);
  if (!target.startsWith(path.resolve(CMS_UPLOADS_DIR) + path.sep)) return false;
  try {
    if (fs.existsSync(target)) {
      fs.unlinkSync(target);
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

module.exports = {
  detectImageType,
  stripJpegMetadata,
  handleProductImageUpload,
  handleCmsImageUpload,
  deleteUnusedCmsUpload,
};
