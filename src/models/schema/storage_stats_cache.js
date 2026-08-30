module.exports = function (sequelize, DataTypes) {
  return sequelize.define(
    'storage_stats_cache',
    {
      id: {
        type: DataTypes.UUID,
        defaultValue: DataTypes.UUIDV4,
        allowNull: false,
        primaryKey: true,
      },
      saved_server_id: {
        type: DataTypes.UUID,
        allowNull: false,
        references: {
          model: 'saved_servers',
          key: 'id',
        },
      },
      device_path: {
        type: DataTypes.STRING(512),
        allowNull: false,
      },
      total_bytes: {
        type: DataTypes.BIGINT,
        allowNull: false,
        defaultValue: 0,
      },
      used_bytes: {
        type: DataTypes.BIGINT,
        allowNull: false,
        defaultValue: 0,
      },
      free_bytes: {
        type: DataTypes.BIGINT,
        allowNull: false,
        defaultValue: 0,
      },
      category_breakdown: {
        type: DataTypes.JSONB,
        allowNull: true,
      },
      scanned_at: {
        type: DataTypes.DATE,
        allowNull: true,
      },
    },
    {
      sequelize,
      tableName: 'storage_stats_cache',
      schema: 'public',
      timestamps: true,
      underscored: true,
      updatedAt: false,
      indexes: [
        {
          unique: true,
          fields: ['saved_server_id', 'device_path'],
          name: 'storage_stats_cache_server_device_unique',
        },
      ],
    }
  );
};
