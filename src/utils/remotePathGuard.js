const { MNT_ROOT } = require('../common/common');
const { createAppError, dirname, basename } = require('./pathValidator');

/**
 * Symlink-aware /mnt boundary enforcement (P1 #2).
 *
 * normalizeAndValidatePath() only checks the lexical path, so a symlink
 * inside /mnt could redirect reads/writes/deletes outside it. These helpers
 * canonicalize paths on the remote server (SFTP realpath, which resolves
 * symlinks) and require the canonical result to stay under the canonical
 * /mnt root. The canonical root is resolved per connection because /mnt
 * itself may be a symlink/mount alias on some servers; the boundary is
 * "wherever /mnt actually points", not the literal string.
 *
 * Policy: symlinks that resolve inside the boundary keep working; anything
 * resolving outside is rejected with 403 PATH_OUTSIDE_MNT. Recursive delete
 * never follows symlinks (see sftpHelpers.deleteRecursive).
 */

const canonicalRootByConnection = new WeakMap();

function isWithinRoot(canonicalPath, canonicalRoot) {
  return (
    canonicalPath === canonicalRoot ||
    canonicalPath.startsWith(`${canonicalRoot}/`)
  );
}

async function canonicalMntRoot(sftp) {
  let cached = canonicalRootByConnection.get(sftp);
  if (!cached) {
    cached = (async () => {
      try {
        const resolved = await sftp.realPath(MNT_ROOT);
        return resolved || MNT_ROOT;
      } catch {
        return MNT_ROOT;
      }
    })();
    canonicalRootByConnection.set(sftp, cached);
  }
  return cached;
}

function outsideError() {
  return createAppError(
    'Path resolves outside /mnt (symlink escape is not allowed)',
    403,
    'PATH_OUTSIDE_MNT'
  );
}

/**
 * Canonicalize an existing remote path and require it to stay inside /mnt.
 * Returns the canonical path. Throws 403 if it escapes; propagates SFTP
 * errors (e.g. not found) unchanged.
 */
async function assertCanonicalWithinMnt(sftp, targetPath) {
  const root = await canonicalMntRoot(sftp);
  const canonical = await sftp.realPath(targetPath);
  if (!canonical || !isWithinRoot(canonical, root)) {
    throw outsideError();
  }
  return canonical;
}

/**
 * For a destination that may not exist yet: canonicalize the nearest
 * existing ancestor, re-attach the remaining segments, and require the
 * result to stay inside /mnt. Returns the canonical destination path.
 */
async function assertDestinationWithinMnt(sftp, destPath) {
  const root = await canonicalMntRoot(sftp);

  let ancestor = destPath;
  const rest = [];
  for (;;) {
    try {
      const canonicalAncestor = await sftp.realPath(ancestor);
      const canonical = rest.length
        ? `${canonicalAncestor}/${rest.join('/')}`
        : canonicalAncestor;
      if (!isWithinRoot(canonical, root)) {
        throw outsideError();
      }
      return canonical;
    } catch (err) {
      if (err.code === 'PATH_OUTSIDE_MNT') throw err;
      const parent = dirname(ancestor);
      if (parent === ancestor || ancestor === MNT_ROOT) {
        throw err;
      }
      rest.unshift(basename(ancestor));
      ancestor = parent;
    }
  }
}

module.exports = {
  canonicalMntRoot,
  isWithinRoot,
  assertCanonicalWithinMnt,
  assertDestinationWithinMnt,
};
