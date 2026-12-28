const crypto = require('crypto');
const SftpClient = require('ssh2-sftp-client');
const { DEFAULT_SSH_PORT, SSH_CONNECT_TIMEOUT_MS, MNT_ROOT } = require('../../common/common');
const { setServerSession, clearServerSession, getServerSession } = require('../../config/redis');
const { shellEscapePath, createAppError } = require('../../utils/pathValidator');
const { listDirectory } = require('../../utils/sftpHelpers');
const { parseDfOutput } = require('../../utils/dashboardHelper');
const { clearTailCache } = require('../../utils/videoTailCache');

/** Allow-listed SSH exec templates — paths must be pre-validated and shell-escaped */
const EXEC_TEMPLATES = {
  DF: (escapedPath) => `df -B1 ${escapedPath} 2>/dev/null | tail -1`,
  DU: (escapedPath) => `du -sb ${escapedPath} 2>/dev/null | cut -f1`,
  FIND_FILES: (escapedPath) => `find ${escapedPath} -type f -printf '%s\t%p\n' 2>/dev/null`,
  STAT_SIZE: (escapedPath) => `stat -c%s ${escapedPath} 2>/dev/null`,
};

/** OpenSSH-style SHA256 fingerprint of a raw host key buffer. */
function hostKeyFingerprint(keyBuffer) {
  const digest = crypto.createHash('sha256').update(keyBuffer).digest('base64');
  return `SHA256:${digest.replace(/=+$/, '')}`;
}

class SshConnectionManager {
  constructor() {
    /** @type {Map<string, object>} */
    this.pool = new Map();
  }

  buildSessionKey(userId, savedServerId) {
    return `${userId}:${savedServerId}`;
  }

  createNotConnectedError() {
    return createAppError('Server not connected', 409, 'NOT_CONNECTED');
  }

  /**
   * Connect with SSH host-key verification (P1 #9).
   *
   * - If `expectedHostKeyFingerprint` is pinned for this saved server, the
   *   presented key must match it exactly; a mismatch aborts the handshake
   *   before the password is sent and throws 409 HOST_KEY_CHANGED.
   * - If nothing is pinned yet, the caller must make a deliberate trust
   *   decision: pass `trustHostKey: true` together with the fingerprint the
   *   user confirmed (`confirmedHostKeyFingerprint`). Without that, the
   *   handshake is aborted before authentication and 409
   *   HOST_KEY_CONFIRMATION_REQUIRED is thrown carrying the fingerprint to
   *   show the user. The password is never sent to an unverified host.
   *
   * Returns the pool entry including `hostKeyFingerprint` so the caller can
   * pin it on the saved server after a confirmed first connection.
   */
  async connect(
    userId,
    savedServerId,
    {
      host,
      port,
      username,
      password,
      expectedHostKeyFingerprint = null,
      trustHostKey = false,
      confirmedHostKeyFingerprint = null,
    }
  ) {
    const sessionKey = this.buildSessionKey(userId, savedServerId);

    if (this.pool.has(sessionKey)) {
      await this.disconnect(userId, savedServerId);
    }

    const sftp = new SftpClient();
    let presentedFingerprint = null;
    let hostKeyRejection = null;

    const connectConfig = {
      host,
      port: port || DEFAULT_SSH_PORT,
      username,
      password,
      readyTimeout: SSH_CONNECT_TIMEOUT_MS,
      hostVerifier: (keyBuffer) => {
        presentedFingerprint = hostKeyFingerprint(keyBuffer);
        if (expectedHostKeyFingerprint) {
          if (presentedFingerprint === expectedHostKeyFingerprint) return true;
          hostKeyRejection = 'changed';
          return false;
        }
        if (trustHostKey && confirmedHostKeyFingerprint === presentedFingerprint) {
          return true;
        }
        hostKeyRejection = 'confirmation_required';
        return false;
      },
    };

    try {
      await sftp.connect(connectConfig);
      await sftp.list(MNT_ROOT);
    } catch (err) {
      try {
        await sftp.end();
      } catch {
        /* ignore */
      }
      if (hostKeyRejection === 'changed') {
        const changed = createAppError(
          'SSH host key has changed since this server was trusted. ' +
            'Connection refused. If the server was legitimately rebuilt, ' +
            'remove and re-add it to trust the new key.',
          409,
          'HOST_KEY_CHANGED'
        );
        changed.expectedHostKeyFingerprint = expectedHostKeyFingerprint;
        changed.presentedHostKeyFingerprint = presentedFingerprint;
        throw changed;
      }
      if (hostKeyRejection === 'confirmation_required') {
        const confirm = createAppError(
          'Confirm the SSH host key fingerprint before connecting to this server for the first time.',
          409,
          'HOST_KEY_CONFIRMATION_REQUIRED'
        );
        confirm.hostKeyFingerprint = presentedFingerprint;
        throw confirm;
      }
      const message = err.message || 'Failed to connect to server';
      throw createAppError(message, 400, 'SSH_CONNECT_FAILED');
    }

    const entry = {
      sftp,
      userId,
      savedServerId,
      host,
      port: port || DEFAULT_SSH_PORT,
      username,
      connectedAt: new Date(),
      hostKeyFingerprint: presentedFingerprint,
    };

    this.pool.set(sessionKey, entry);

    const sshClient = sftp.client;
    if (sshClient) {
      const onDrop = () => this.handleConnectionDrop(userId, savedServerId);
      sshClient.once('close', onDrop);
      sshClient.once('end', onDrop);
      sshClient.once('error', onDrop);
    }

    await setServerSession(userId, savedServerId);
    return entry;
  }

  async handleConnectionDrop(userId, savedServerId) {
    const sessionKey = this.buildSessionKey(userId, savedServerId);
    const entry = this.pool.get(sessionKey);
    if (!entry) return;

    this.pool.delete(sessionKey);
    clearTailCache(entry.sftp);
    try {
      await entry.sftp.end();
    } catch {
      /* ignore */
    }
    try {
      await clearServerSession(userId, savedServerId);
    } catch {
      /* ignore */
    }
  }

  getConnection(userId, savedServerId) {
    const entry = this.pool.get(this.buildSessionKey(userId, savedServerId));
    if (!entry) {
      throw this.createNotConnectedError();
    }
    return entry;
  }

  isConnected(userId, savedServerId) {
    return this.pool.has(this.buildSessionKey(userId, savedServerId));
  }

  async disconnect(userId, savedServerId) {
    const sessionKey = this.buildSessionKey(userId, savedServerId);
    const entry = this.pool.get(sessionKey);

    if (!entry) {
      await clearServerSession(userId, savedServerId);
      return;
    }

    this.pool.delete(sessionKey);
    clearTailCache(entry.sftp);

    try {
      await entry.sftp.end();
    } catch {
      /* ignore */
    }

    await clearServerSession(userId, savedServerId);
  }

  async listMntRoot(userId, savedServerId) {
    const { sftp } = this.getConnection(userId, savedServerId);
    return listDirectory(sftp, MNT_ROOT, { isRootListing: true });
  }

  execRaw(userId, savedServerId, command) {
    const { sftp } = this.getConnection(userId, savedServerId);
    const sshClient = sftp.client;

    if (!sshClient) {
      throw createAppError('SSH client unavailable', 500);
    }

    return new Promise((resolve, reject) => {
      sshClient.exec(command, (err, stream) => {
        if (err) {
          reject(createAppError(err.message || 'SSH exec failed', 500));
          return;
        }

        let stdout = '';
        let stderr = '';

        stream.on('data', (data) => {
          stdout += data.toString();
        });
        stream.stderr.on('data', (data) => {
          stderr += data.toString();
        });
        stream.on('close', (code) => {
          if (code !== 0 && !stdout.trim()) {
            reject(createAppError(stderr.trim() || `SSH exec exited with code ${code}`, 500));
            return;
          }
          resolve(stdout);
        });
      });
    });
  }

  async execDf(userId, savedServerId, validatedPath) {
    const escaped = shellEscapePath(validatedPath);
    const output = await this.execRaw(userId, savedServerId, EXEC_TEMPLATES.DF(escaped));
    return parseDfOutput(output);
  }

  async execFindFiles(userId, savedServerId, validatedPath) {
    const escaped = shellEscapePath(validatedPath);
    const output = await this.execRaw(userId, savedServerId, EXEC_TEMPLATES.FIND_FILES(escaped));
    return String(output || '')
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .map((line) => {
        const tab = line.indexOf('\t');
        if (tab === -1) return { path: line, size: 0 };
        return { path: line.slice(tab + 1), size: Number(line.slice(0, tab)) || 0 };
      });
  }

  async getSessionMeta(userId, savedServerId) {
    const inMemory = this.isConnected(userId, savedServerId);
    const redisMeta = await getServerSession(userId, savedServerId);
    return {
      connected: inMemory,
      connectedAt: inMemory ? this.getConnection(userId, savedServerId).connectedAt : null,
      redis: redisMeta,
    };
  }
}

const sshConnectionManager = new SshConnectionManager();

sshConnectionManager.hostKeyFingerprint = hostKeyFingerprint;

module.exports = sshConnectionManager;
