const SftpClient = require('ssh2-sftp-client');
const { DEFAULT_SSH_PORT, SSH_CONNECT_TIMEOUT_MS, MNT_ROOT } = require('../../common/common');
const { setServerSession, clearServerSession, getServerSession } = require('../../config/redis');
const { shellEscapePath, createAppError } = require('../../utils/pathValidator');
const { listDirectory } = require('../../utils/sftpHelpers');
const { parseDfOutput } = require('../../utils/dashboardHelper');

/** Allow-listed SSH exec templates — paths must be pre-validated and shell-escaped */
const EXEC_TEMPLATES = {
  DF: (escapedPath) => `df -B1 ${escapedPath} 2>/dev/null | tail -1`,
  DU: (escapedPath) => `du -sb ${escapedPath} 2>/dev/null | cut -f1`,
  FIND_FILES: (escapedPath) => `find ${escapedPath} -type f 2>/dev/null`,
  STAT_SIZE: (escapedPath) => `stat -c%s ${escapedPath} 2>/dev/null`,
};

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

  async connect(userId, savedServerId, { host, port, username, password }) {
    const sessionKey = this.buildSessionKey(userId, savedServerId);

    if (this.pool.has(sessionKey)) {
      await this.disconnect(userId, savedServerId);
    }

    const sftp = new SftpClient();
    const connectConfig = {
      host,
      port: port || DEFAULT_SSH_PORT,
      username,
      password,
      readyTimeout: SSH_CONNECT_TIMEOUT_MS,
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
      .filter(Boolean);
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

module.exports = sshConnectionManager;
