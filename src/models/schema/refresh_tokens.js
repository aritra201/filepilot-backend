module.exports = function (sequelize, DataTypes) {
  return sequelize.define(
    'refresh_tokens',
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
      token_hash: {
        type: DataTypes.STRING(128),
        allowNull: false,
        unique: true,
      },
      device_info: {
        type: DataTypes.TEXT,
        allowNull: true,
      },
      expires_at: {
        type: DataTypes.DATE,
        allowNull: false,
      },
      revoked_at: {
        type: DataTypes.DATE,
        allowNull: true,
      },
    },
    {
      sequelize,
      tableName: 'refresh_tokens',
      schema: 'public',
      timestamps: true,
      underscored: true,
      updatedAt: false,
    }
  );
};
