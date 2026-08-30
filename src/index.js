require('dotenv').config();

const { createApp } = require('./app');
const { port } = require('./config/config');
const { connectDb } = require('./config/db');

const app = createApp();

const UPLOAD_REQUEST_TIMEOUT_MS = 60 * 60 * 1000;

const server = app.listen(port, async () => {
  try {
    await connectDb();
    console.log(`Server running at http://localhost:${port}`);
    console.log(`API base: http://localhost:${port}/api/v1`);
  } catch (err) {
    console.error('Failed to start server:', err.message);
    process.exit(1);
  }
});

server.timeout = UPLOAD_REQUEST_TIMEOUT_MS;
server.requestTimeout = UPLOAD_REQUEST_TIMEOUT_MS;
server.headersTimeout = UPLOAD_REQUEST_TIMEOUT_MS + 60_000;

module.exports = app;
