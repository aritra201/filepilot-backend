module.exports = function (sequelize, DataTypes) {
  return sequelize.define(
    'otp_verifications',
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
      otp_code_hash: {
        type: DataTypes.STRING(128),
        allowNull: false,
      },
      purpose: {
        type: DataTypes.ENUM('signup', 'reset_password'),
        allowNull: false,
      },
      expires_at: {
        type: DataTypes.DATE,
        allowNull: false,
      },
      attempts: {
        type: DataTypes.INTEGER,
        allowNull: false,
        defaultValue: 0,
      },
      consumed_at: {
        type: DataTypes.DATE,
        allowNull: true,
      },
    },
    {
      sequelize,
      tableName: 'otp_verifications',
      schema: 'public',
      timestamps: true,
      underscored: true,
      updatedAt: false,
    }
  );
};
