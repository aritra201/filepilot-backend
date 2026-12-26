module.exports = function (sequelize, DataTypes) {
  return sequelize.define(
    'saved_servers',
    {
      id: {
        type: DataTypes.UUID,
        defaultValue: DataTypes.UUIDV4,
        allowNull: false,
        primaryKey: true,
      },
      user_id: {
        type: DataTypes.INTEGER,
        allowNull: false,
        references: {
          model: 'users',
          key: 'id',
        },
      },
      label: {
        type: DataTypes.STRING(255),
        allowNull: false,
      },
      host: {
        type: DataTypes.STRING(255),
        allowNull: false,
      },
      port: {
        type: DataTypes.INTEGER,
        allowNull: false,
        defaultValue: 22,
      },
      last_username: {
        type: DataTypes.STRING(255),
        allowNull: true,
      },
      auth_method: {
        type: DataTypes.ENUM('password', 'private_key'),
        allowNull: false,
        defaultValue: 'password',
      },
      private_key_encrypted: {
        type: DataTypes.TEXT,
        allowNull: true,
      },
      host_key_fingerprint: {
        // Pinned SSH host key fingerprint (SHA256:...) confirmed by the
        // user on first connection; null until first trusted connect.
        type: DataTypes.STRING(255),
        allowNull: true,
      },
      last_connected_at: {
        type: DataTypes.DATE,
        allowNull: true,
      },
    },
    {
      sequelize,
      tableName: 'saved_servers',
      schema: 'public',
      timestamps: true,
      underscored: true,
    }
  );
};
