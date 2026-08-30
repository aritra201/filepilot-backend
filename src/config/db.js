const { sequelize } = require('./db_con');
const { dbConfig } = require('./config');
require('../models/init-models');

const connectDb = async () => {
  try {
    await sequelize.authenticate();
    console.log('Database connection established successfully.');

    if (dbConfig.sync) {
      await sequelize.sync({ alter: dbConfig.alter });
      console.log(
        `Database tables synchronized${dbConfig.alter ? ' (alter mode)' : ''}.`
      );
    }
  } catch (error) {
    console.error('Unable to connect to the database:', error);
    throw error;
  }
};

module.exports = {
  sequelize,
  connectDb,
};
