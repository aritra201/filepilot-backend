const { sequelize } = require('../config/db_con');
const { DataTypes } = require('sequelize');

const userSchema = require('./schema/users');
const otpVerificationSchema = require('./schema/otp_verifications');
const refreshTokenSchema = require('./schema/refresh_tokens');
const savedServerSchema = require('./schema/saved_servers');
const storageStatsCacheSchema = require('./schema/storage_stats_cache');

const users = userSchema(sequelize, DataTypes);
const otp_verifications = otpVerificationSchema(sequelize, DataTypes);
const refresh_tokens = refreshTokenSchema(sequelize, DataTypes);
const saved_servers = savedServerSchema(sequelize, DataTypes);
const storage_stats_cache = storageStatsCacheSchema(sequelize, DataTypes);

otp_verifications.belongsTo(users, { foreignKey: 'user_id', as: 'user' });
users.hasMany(otp_verifications, { foreignKey: 'user_id', as: 'otp_verifications' });

refresh_tokens.belongsTo(users, { foreignKey: 'user_id', as: 'user' });
users.hasMany(refresh_tokens, { foreignKey: 'user_id', as: 'refresh_tokens' });

saved_servers.belongsTo(users, { foreignKey: 'user_id', as: 'user' });
users.hasMany(saved_servers, { foreignKey: 'user_id', as: 'saved_servers' });

storage_stats_cache.belongsTo(saved_servers, {
  foreignKey: 'saved_server_id',
  as: 'saved_server',
});
saved_servers.hasMany(storage_stats_cache, {
  foreignKey: 'saved_server_id',
  as: 'storage_stats',
});

module.exports = {
  users,
  otp_verifications,
  refresh_tokens,
  saved_servers,
  storage_stats_cache,
  sequelize,
};
