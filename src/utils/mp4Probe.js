const { extname } = require('path');

const VIDEO_EXTENSIONS = new Set(['.mp4', '.m4v', '.mov']);

function isVideoPath(filePath) {
  return VIDEO_EXTENSIONS.has(extname(filePath).toLowerCase());
}

function readSftpRange(sftp, filePath, start, end) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    const stream = sftp.createReadStream(filePath, { start, end });
    stream.on('data', (chunk) => chunks.push(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(Buffer.concat(chunks)));
  });
}

function scanBufferForCodecs(buf) {
  const s = buf.toString('latin1');
  const found = [];
  if (/hvc1|hev1|hvcC/i.test(s)) found.push('HEVC');
  if (/avc1|avc3|avcC/i.test(s)) found.push('H.264');
  if (/av01|av1C/i.test(s)) found.push('AV1');
  if (/ac-3|ec-3|dac3/i.test(s)) found.push('AC3');
  return found;
}

async function probeMp4(sftp, filePath, fileSize) {
  const size = Number(fileSize);
  if (!Number.isFinite(size) || size < 12) return null;

  const headLen = Math.min(256 * 1024, size);
  const tailLen = Math.min(2 * 1024 * 1024, size);

  const head = await readSftpRange(sftp, filePath, 0, headLen - 1);
  const tail =
    tailLen < size
      ? await readSftpRange(sftp, filePath, size - tailLen, size - 1)
      : head;

  const headText = head.toString('latin1');
  const tailText = tail.toString('latin1');
  const moovInHead = headText.includes('moov');
  const moovInTail = tailText.includes('moov');
  const codecs = [...new Set([...scanBufferForCodecs(head), ...scanBufferForCodecs(tail)])];

  return {
    fastStart: moovInHead,
    moovAtEnd: !moovInHead && moovInTail,
    codecs,
    mobileFriendly:
      codecs.includes('H.264') &&
      !codecs.includes('HEVC') &&
      !codecs.includes('AV1') &&
      !codecs.includes('AC3'),
  };
}

module.exports = {
  isVideoPath,
  readSftpRange,
  probeMp4,
};
