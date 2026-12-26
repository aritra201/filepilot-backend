'use strict';
/**
 * Isolated regression tests for the 13 P1 fixes (CODEBASE_REVIEW.md).
 * Run: npm test   (node --test tests/p1-fixes.verify.js)
 * No database, network, Redis or real SSH server is used: SFTP is an
 * in-memory fake and secrets are test-only fixtures set below.
 */
process.env.NODE_ENV = process.env.NODE_ENV || 'test';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-access-secret-0123456789abcdef0123456789';
process.env.JWT_SECRET_REFRESH =
  process.env.JWT_SECRET_REFRESH || 'test-refresh-secret-0123456789abcdef012345678';

const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('child_process');
const { Readable, Writable } = require('stream');
const path = require('path');

const authHelper = require('../src/utils/authHelper');
const { getTailBuffer, clearTailCache } = require('../src/utils/videoTailCache');
const {
  copyEntry,
  moveEntry,
  deleteRecursive,
  assertValidCopyMoveDestination,
} = require('../src/utils/sftpHelpers');
const {
  assertCanonicalWithinMnt,
  assertDestinationWithinMnt,
} = require('../src/utils/remotePathGuard');
const { createRateLimiter } = require('../src/middlewares/rateLimit');

/* ---------------- in-memory fake SFTP ---------------- */

function makeFakeSftp(initial = {}) {
  // entries: path -> { type: 'dir'|'file'|'link', content?: Buffer, target?: string, mtime?: number }
  const entries = new Map(Object.entries(initial));
  const ensureParents = (p) => {
    const parts = p.split('/').filter(Boolean);
    let cur = '';
    for (let i = 0; i < parts.length - 1; i += 1) {
      cur += `/${parts[i]}`;
      if (!entries.has(cur)) entries.set(cur, { type: 'dir' });
    }
  };
  for (const p of [...entries.keys()]) ensureParents(p);
  if (!entries.has('/mnt')) entries.set('/mnt', { type: 'dir' });

  const resolve = (p, depth = 0) => {
    if (depth > 20) throw new Error('Too many symlink levels');
    const parts = p.split('/').filter(Boolean);
    let cur = '';
    for (let i = 0; i < parts.length; i += 1) {
      cur += `/${parts[i]}`;
      const entry = entries.get(cur);
      if (entry && entry.type === 'link') {
        const rest = parts.slice(i + 1).join('/');
        const target = entry.target.startsWith('/')
          ? entry.target
          : `${cur.split('/').slice(0, -1).join('/')}/${entry.target}`;
        return resolve(rest ? `${target}/${rest}` : target, depth + 1);
      }
    }
    return p;
  };

  const statShape = (entry) => ({
    isDirectory: entry.type === 'dir',
    isFile: entry.type === 'file',
    isSymbolicLink: entry.type === 'link',
    size: entry.content ? entry.content.length : 0,
    modifyTime: entry.mtime ?? 1000,
    mode: 0o100644,
  });

  const notFound = (p) => {
    const err = new Error(`No such file: ${p}`);
    err.code = 2;
    return err;
  };

  return {
    entries,
    async realPath(p) {
      const resolved = resolve(p);
      if (!entries.has(resolved)) throw notFound(p);
      return resolved;
    },
    async lstat(p) {
      const entry = entries.get(p);
      if (!entry) throw notFound(p);
      return statShape(entry);
    },
    async stat(p) {
      const resolved = resolve(p);
      const entry = entries.get(resolved);
      if (!entry) throw notFound(p);
      return statShape(entry);
    },
    async list(dir) {
      const resolved = resolve(dir);
      const prefix = resolved === '/' ? '/' : `${resolved}/`;
      const out = [];
      for (const [p, entry] of entries) {
        if (!p.startsWith(prefix) || p === resolved) continue;
        const rest = p.slice(prefix.length);
        if (rest.includes('/')) continue;
        out.push({
          name: rest,
          type: entry.type === 'dir' ? 'd' : entry.type === 'link' ? 'l' : '-',
          size: entry.content ? entry.content.length : 0,
          modifyTime: entry.mtime ?? 1000,
        });
      }
      return out;
    },
    async mkdir(p, recursive) {
      if (entries.has(p)) throw new Error(`mkdir: ${p} exists`);
      if (recursive) ensureParents(`${p}/.keep`);
      entries.set(p, { type: 'dir' });
    },
    async rmdir(p) {
      entries.delete(p);
    },
    async delete(p) {
      if (!entries.has(p)) throw notFound(p);
      entries.delete(p);
    },
    async rename(src, dest) {
      const resolvedSrc = entries.has(src) ? src : resolve(src);
      if (!entries.has(resolvedSrc)) throw notFound(src);
      // move subtree
      const moves = [...entries.keys()].filter(
        (p) => p === resolvedSrc || p.startsWith(`${resolvedSrc}/`)
      );
      for (const p of moves) {
        entries.set(dest + p.slice(resolvedSrc.length), entries.get(p));
        entries.delete(p);
      }
    },
    createReadStream(p, opts = {}) {
      const resolved = resolve(p);
      const entry = entries.get(resolved);
      if (!entry || entry.type !== 'file') {
        const stream = new Readable({ read() {} });
        process.nextTick(() => stream.emit('error', notFound(p)));
        return stream;
      }
      const start = opts.start ?? 0;
      const end = opts.end ?? entry.content.length - 1;
      return Readable.from(entry.content.subarray(start, end + 1));
    },
    createWriteStream(p, opts = {}) {
      const chunks = [];
      const stream = new Writable({
        write(chunk, enc, cb) {
          chunks.push(Buffer.from(chunk));
          cb();
        },
      });
      if (opts.flags === 'wx' && entries.has(p)) {
        process.nextTick(() => {
          const err = new Error(`EEXIST: ${p}`);
          err.code = 'EEXIST';
          stream.emit('error', err);
        });
        return stream;
      }
      stream.on('finish', () => {
        entries.set(p, { type: 'file', content: Buffer.concat(chunks), mtime: 2000 });
        stream.emit('close');
      });
      return stream;
    },
  };
}

/* ---------------- P1 #3 / #4: token purpose + uniqueness ---------------- */

test('P1#3 password-reset token is rejected as an access token', () => {
  const claims = { userId: 1, email: 'a@example.com', displayName: 'A' };
  const reset = authHelper.generatePasswordResetToken(claims);
  assert.throws(() => authHelper.verifyAccessToken(reset));
  assert.equal(authHelper.verifyPasswordResetToken(reset).userId, 1);

  const access = authHelper.generateAccessToken(claims);
  assert.equal(authHelper.verifyAccessToken(access).tokenType, 'access');
  assert.throws(() => authHelper.verifyPasswordResetToken(access));

  const refresh = authHelper.generateRefreshToken(claims);
  assert.throws(() => authHelper.verifyAccessToken(refresh));
  assert.equal(authHelper.verifyRefreshToken(refresh).tokenType, 'refresh');
});

test('P1#3 legacy token without purpose/issuer/audience is rejected', () => {
  const jwt = require('jsonwebtoken');
  const legacy = jwt.sign(
    { userId: 1, email: 'a@example.com' },
    process.env.JWT_SECRET,
    { expiresIn: '15m' }
  );
  assert.throws(() => authHelper.verifyAccessToken(legacy));
});

test('P1#4 refresh tokens minted in the same second are unique', () => {
  const claims = { userId: 1, email: 'a@example.com', displayName: 'A' };
  const tokens = new Set();
  for (let i = 0; i < 200; i += 1) {
    tokens.add(authHelper.generateRefreshToken(claims));
  }
  assert.equal(tokens.size, 200);
});

/* ---------------- P1 #13: fail-closed JWT secrets ---------------- */

function loadConfigWithEnv(env) {
  const script = "require('./src/config/config'); console.log('LOADED')";
  try {
    const out = execFileSync(process.execPath, ['-e', script], {
      cwd: path.join(__dirname, '..'),
      env: { ...process.env, JWT_SECRET: '', JWT_SECRET_REFRESH: '', ...env },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { ok: true, out };
  } catch (err) {
    return { ok: false, out: `${err.stdout || ''}${err.stderr || ''}` };
  }
}

test('P1#13 production refuses to start without JWT secrets', () => {
  const result = loadConfigWithEnv({ NODE_ENV: 'production' });
  assert.equal(result.ok, false);
  assert.match(result.out, /JWT_SECRET/);
});

test('P1#13 production refuses weak/placeholder and identical secrets', () => {
  const weak = loadConfigWithEnv({
    NODE_ENV: 'production',
    JWT_SECRET: 'change-me-refresh-secret',
    JWT_SECRET_REFRESH: 'x'.repeat(48),
  });
  assert.equal(weak.ok, false);

  const same = 'y'.repeat(48);
  const identical = loadConfigWithEnv({
    NODE_ENV: 'production',
    JWT_SECRET: same,
    JWT_SECRET_REFRESH: same,
  });
  assert.equal(identical.ok, false);
  assert.match(identical.out, /must be different/);
});

test('P1#13 development needs explicit secrets or explicit ephemeral opt-in', () => {
  const missing = loadConfigWithEnv({ NODE_ENV: 'development' });
  assert.equal(missing.ok, false);

  const ephemeral = loadConfigWithEnv({
    NODE_ENV: 'development',
    ALLOW_EPHEMERAL_DEV_SECRETS: 'true',
  });
  assert.equal(ephemeral.ok, true);
});

/* ---------------- P1 #1: video tail cache isolation ---------------- */

test('P1#1 tail cache never crosses connections and respects mtime', async () => {
  const makeConn = (byte) => {
    let reads = 0;
    return {
      reads: () => reads,
      createReadStream(p, opts = {}) {
        reads += 1;
        const size = 1024;
        const buf = Buffer.alloc(size, byte);
        return Readable.from(buf.subarray(opts.start ?? 0, (opts.end ?? size - 1) + 1));
      },
    };
  };
  const connA = makeConn(0xaa);
  const connB = makeConn(0xbb);

  const tailA = await getTailBuffer(connA, '/mnt/disk/movie.mp4', 1024, 111);
  const tailB = await getTailBuffer(connB, '/mnt/disk/movie.mp4', 1024, 111);
  assert.equal(tailA[0], 0xaa);
  assert.equal(tailB[0], 0xbb);

  // Same connection + same version: cached, no second remote read.
  await getTailBuffer(connA, '/mnt/disk/movie.mp4', 1024, 111);
  assert.equal(connA.reads(), 1);

  // Same path/size but new mtime (replaced file): re-read.
  await getTailBuffer(connA, '/mnt/disk/movie.mp4', 1024, 222);
  assert.equal(connA.reads(), 2);

  clearTailCache(connA);
  await getTailBuffer(connA, '/mnt/disk/movie.mp4', 1024, 222);
  assert.equal(connA.reads(), 3);
});

/* ---------------- P1 #2: symlink boundary ---------------- */

test('P1#2 canonical guard rejects symlink escape, allows internal links', async () => {
  const sftp = makeFakeSftp({
    '/mnt/disk/real.txt': { type: 'file', content: Buffer.from('hi') },
    '/mnt/disk/escape': { type: 'link', target: '/etc' },
    '/etc/passwd': { type: 'file', content: Buffer.from('root') },
    '/mnt/disk/inside-link': { type: 'link', target: '/mnt/disk/real.txt' },
  });
  await assert.rejects(
    () => assertCanonicalWithinMnt(sftp, '/mnt/disk/escape/passwd'),
    (err) => err.code === 'PATH_OUTSIDE_MNT' && err.statusCode === 403
  );
  await assert.rejects(
    () => assertDestinationWithinMnt(sftp, '/mnt/disk/escape/new.txt'),
    (err) => err.code === 'PATH_OUTSIDE_MNT'
  );
  const ok = await assertCanonicalWithinMnt(sftp, '/mnt/disk/inside-link');
  assert.equal(ok, '/mnt/disk/real.txt');
  const dest = await assertDestinationWithinMnt(sftp, '/mnt/disk/newdir/new.txt');
  assert.equal(dest, '/mnt/disk/newdir/new.txt');
});

test('P1#2 recursive delete removes a symlink itself, never its target', async () => {
  const sftp = makeFakeSftp({
    '/mnt/disk/folder/keep.txt': { type: 'file', content: Buffer.from('keep') },
    '/mnt/disk/folder/link': { type: 'link', target: '/etc' },
    '/etc/passwd': { type: 'file', content: Buffer.from('root') },
  });
  await deleteRecursive(sftp, '/mnt/disk/folder');
  assert.equal(sftp.entries.has('/mnt/disk/folder'), false);
  assert.equal(sftp.entries.has('/etc/passwd'), true);
});

/* ---------------- P1 #5 / #6: copy/move safety ---------------- */

test('P1#5 copy into itself or descendant is rejected before mutation', async () => {
  assert.throws(
    () => assertValidCopyMoveDestination('/mnt/disk/a', '/mnt/disk/a'),
    (err) => err.code === 'SAME_PATH'
  );
  assert.throws(
    () => assertValidCopyMoveDestination('/mnt/disk/a', '/mnt/disk/a/b/c'),
    (err) => err.code === 'INVALID_DESTINATION'
  );
  // Sibling with a common prefix is fine (segment-aware check).
  assertValidCopyMoveDestination('/mnt/disk/a', '/mnt/disk/ab');

  const sftp = makeFakeSftp({
    '/mnt/disk/a/file.txt': { type: 'file', content: Buffer.from('x') },
  });
  await assert.rejects(
    () => copyEntry(sftp, '/mnt/disk/a', '/mnt/disk/a/copy'),
    (err) => err.code === 'INVALID_DESTINATION'
  );
  assert.equal(sftp.entries.has('/mnt/disk/a/copy'), false);
});

test('P1#6 copy/move never overwrite an existing destination', async () => {
  const sftp = makeFakeSftp({
    '/mnt/disk/src.txt': { type: 'file', content: Buffer.from('new') },
    '/mnt/disk/dest.txt': { type: 'file', content: Buffer.from('original') },
  });
  await assert.rejects(
    () => copyEntry(sftp, '/mnt/disk/src.txt', '/mnt/disk/dest.txt'),
    (err) => err.code === 'DESTINATION_EXISTS' && err.statusCode === 409
  );
  assert.equal(sftp.entries.get('/mnt/disk/dest.txt').content.toString(), 'original');

  await assert.rejects(
    () => moveEntry(sftp, '/mnt/disk/src.txt', '/mnt/disk/dest.txt'),
    (err) => err.code === 'DESTINATION_EXISTS'
  );
  assert.equal(sftp.entries.has('/mnt/disk/src.txt'), true);
  assert.equal(sftp.entries.get('/mnt/disk/dest.txt').content.toString(), 'original');
});

test('P1#5/#6 normal directory copy and move still work', async () => {
  const sftp = makeFakeSftp({
    '/mnt/disk/a/one.txt': { type: 'file', content: Buffer.from('1') },
    '/mnt/disk/a/sub/two.txt': { type: 'file', content: Buffer.from('2') },
  });
  await copyEntry(sftp, '/mnt/disk/a', '/mnt/disk/b');
  assert.equal(sftp.entries.get('/mnt/disk/b/one.txt').content.toString(), '1');
  assert.equal(sftp.entries.get('/mnt/disk/b/sub/two.txt').content.toString(), '2');

  await moveEntry(sftp, '/mnt/disk/b', '/mnt/disk/c');
  assert.equal(sftp.entries.has('/mnt/disk/b'), false);
  assert.equal(sftp.entries.get('/mnt/disk/c/one.txt').content.toString(), '1');
});

/* ---------------- P1 #7: rate limiting ---------------- */

test('P1#7 rate limiter returns 429 after the limit, per key', () => {
  const limiter = createRateLimiter({
    name: 'test',
    windowMs: 60 * 1000,
    max: 2,
    keyFn: (req) => req.ip,
  });
  const run = (ip) => {
    let status = 200;
    let nexted = false;
    const res = {
      set() {},
      status(code) {
        status = code;
        return this;
      },
      json() {
        return this;
      },
    };
    limiter({ ip }, res, () => {
      nexted = true;
    });
    return { status, nexted };
  };
  assert.equal(run('1.1.1.1').nexted, true);
  assert.equal(run('1.1.1.1').nexted, true);
  const blocked = run('1.1.1.1');
  assert.equal(blocked.nexted, false);
  assert.equal(blocked.status, 429);
  // A different key is unaffected.
  assert.equal(run('2.2.2.2').nexted, true);
});

/* ---------------- P1 #8: upload limits ---------------- */

test('P1#8 chunk uploads are small-capped; normal uploads are disk-backed and bounded', () => {
  const controller = require('../src/modules/files/file.controller');
  assert.equal(controller.multerChunkUpload.limits.fileSize, 4 * 1024 * 1024);
  assert.equal(controller.multerChunkUpload.limits.files, 1);
  assert.equal(controller.multerUpload.limits.files, 20);
  assert.ok(controller.multerUpload.limits.fileSize >= 1024 * 1024 * 1024);
  // Disk storage exposes getDestination/getFilename; memory storage does not
  // write to disk. The service streams from file.path (see files.service).
  assert.equal(typeof controller.multerUpload.storage.getDestination, 'function');
});

/* ---------------- P1 #9: host key fingerprint ---------------- */

test('P1#9 host key fingerprint is OpenSSH-style and key-specific', () => {
  const sshService = require('../src/modules/ssh/ssh.service');
  const fp1 = sshService.hostKeyFingerprint(Buffer.from('fake-host-key-one'));
  const fp2 = sshService.hostKeyFingerprint(Buffer.from('fake-host-key-two'));
  assert.match(fp1, /^SHA256:[A-Za-z0-9+/]+$/);
  assert.notEqual(fp1, fp2);
  assert.equal(fp1, sshService.hostKeyFingerprint(Buffer.from('fake-host-key-one')));
});

/* ---------------- P1 #10: in-process scan scheduling ---------------- */

test('P1#10 storage scans are scheduled in-process and de-duplicated', async () => {
  const sshService = require('../src/modules/ssh/ssh.service');
  const jobs = require('../src/services/jobs.service');
  const original = sshService.isConnected;
  sshService.isConnected = () => true;
  try {
    const first = jobs.enqueueStorageScan(1, 'server-1');
    const second = jobs.enqueueStorageScan(1, 'server-1');
    assert.equal(first, second);
    assert.match(first.id, /^scan-server-1-/);
    // The scan itself will fail (no real connection) but must not throw
    // synchronously or leave an unhandled rejection.
    await assert.rejects(first.promise);
  } finally {
    sshService.isConnected = original;
  }
  assert.throws(
    () => jobs.enqueueStorageScan(1, 'server-1'),
    (err) => err.code === 'NOT_CONNECTED'
  );
});

/* ---------------- P1 #11: Archiver 8 folder zip ---------------- */

test('P1#11 folder archive produces a real ZIP via ZipArchive', async () => {
  const { ZipArchive } = require('archiver');
  const { appendDirToArchive } = require('../src/modules/files/files.service');
  const sftp = makeFakeSftp({
    '/mnt/disk/folder/hello.txt': { type: 'file', content: Buffer.from('hello zip') },
    '/mnt/disk/folder/sub/nested.txt': { type: 'file', content: Buffer.from('nested') },
  });
  const archive = new ZipArchive({ zlib: { level: 5 } });
  const chunks = [];
  archive.on('data', (chunk) => chunks.push(chunk));
  const done = new Promise((resolve, reject) => {
    archive.on('end', resolve);
    archive.on('error', reject);
  });
  await appendDirToArchive(sftp, '/mnt/disk/folder', '', archive);
  await archive.finalize();
  await done;
  const zip = Buffer.concat(chunks);
  assert.equal(zip.subarray(0, 2).toString(), 'PK');
  assert.ok(zip.includes(Buffer.from('hello.txt')));
  assert.ok(zip.includes(Buffer.from('sub/nested.txt')));
});

/* ---------------- P1 #12: mobile download validation ---------------- */

test('P1#12 mobile download validation rejects HTTP error bodies', async () => {
  const { validateDownloadResult } = await import(
    '../../mobile/src/utils/downloadValidation.js'
  );
  assert.equal(
    validateDownloadResult({ uri: 'file:///x', status: 401 }, { expectedSize: 10, actualSize: 40 }).ok,
    false
  );
  assert.equal(
    validateDownloadResult({ uri: 'file:///x', status: 500 }, {}).ok,
    false
  );
  assert.equal(
    validateDownloadResult({ uri: 'file:///x', status: 200 }, { expectedSize: 10, actualSize: 10 }).ok,
    true
  );
  assert.equal(
    validateDownloadResult({ uri: 'file:///x', status: 200 }, { expectedSize: 10, actualSize: 4 }).ok,
    false
  );
  assert.equal(validateDownloadResult(null, {}).ok, false);
  // Unknown-size downloads (folder ZIP) with 200 are accepted.
  assert.equal(
    validateDownloadResult({ uri: 'file:///x', status: 200 }, { expectedSize: 0, actualSize: 123 }).ok,
    true
  );
});
