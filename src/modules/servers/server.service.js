const { DEFAULT_SSH_PORT, MNT_ROOT } = require('../../common/common');
const { saved_servers } = require('../../models/init-models');
const sshService = require('../ssh/ssh.service');
const { createAppError } = require('../../utils/pathValidator');
const { enqueueStorageScan } = require('../../services/jobs.service');

async function assertServerOwnership(userId, savedServerId) {
  const server = await saved_servers.findOne({
    where: { id: savedServerId, user_id: userId },
  });

  if (!server) {
    throw createAppError('Saved server not found', 404);
  }

  return server;
}

async function listSavedServers(userId) {
  const servers = await saved_servers.findAll({
    where: { user_id: userId },
    order: [['updated_at', 'DESC']],
  });

  return servers.map((s) => ({
    id: s.id,
    label: s.label,
    host: s.host,
    port: s.port,
    last_username: s.last_username,
    auth_method: s.auth_method,
    last_connected_at: s.last_connected_at,
    connected: sshService.isConnected(userId, s.id),
    created_at: s.created_at,
    updated_at: s.updated_at,
  }));
}

async function connectAndRegister(userId, savedServer, credentials) {
  const { username, password } = credentials;

  await sshService.connect(userId, savedServer.id, {
    host: savedServer.host,
    port: savedServer.port,
    username,
    password,
  });

  await savedServer.update({
    last_username: username,
    last_connected_at: new Date(),
  });

  const rootEntries = await sshService.listMntRoot(userId, savedServer.id);

  try {
    await enqueueStorageScan(userId, savedServer.id);
  } catch (err) {
    console.warn('Could not enqueue storage scan on connect:', err.message);
  }

  return {
    savedServerId: savedServer.id,
    label: savedServer.label,
    host: savedServer.host,
    port: savedServer.port,
    rootPath: MNT_ROOT,
    rootEntries,
  };
}

async function firstTimeConnect(userId, { host, port, username, password, label }) {
  const normalizedHost = host.trim();
  const serverPort = port || DEFAULT_SSH_PORT;

  let savedServer = await saved_servers.findOne({
    where: {
      user_id: userId,
      host: normalizedHost,
      port: serverPort,
    },
  });

  if (!savedServer) {
    savedServer = await saved_servers.create({
      user_id: userId,
      label: label?.trim() || normalizedHost,
      host: normalizedHost,
      port: serverPort,
      last_username: username.trim(),
      auth_method: 'password',
    });
  }

  return connectAndRegister(userId, savedServer, { username, password });
}

async function reconnect(userId, savedServerId, { username, password }) {
  const savedServer = await assertServerOwnership(userId, savedServerId);
  return connectAndRegister(userId, savedServer, { username, password });
}

async function disconnect(userId, savedServerId) {
  await assertServerOwnership(userId, savedServerId);
  await sshService.disconnect(userId, savedServerId);
  return { savedServerId, disconnected: true };
}

async function renameServer(userId, savedServerId, label) {
  const savedServer = await assertServerOwnership(userId, savedServerId);
  await savedServer.update({ label: label.trim() });
  return {
    id: savedServer.id,
    label: savedServer.label,
  };
}

async function deleteSavedServer(userId, savedServerId) {
  const savedServer = await assertServerOwnership(userId, savedServerId);

  if (sshService.isConnected(userId, savedServerId)) {
    await sshService.disconnect(userId, savedServerId);
  }

  await savedServer.destroy();
  return { id: savedServerId, deleted: true };
}

module.exports = {
  listSavedServers,
  firstTimeConnect,
  reconnect,
  disconnect,
  renameServer,
  deleteSavedServer,
  assertServerOwnership,
};
