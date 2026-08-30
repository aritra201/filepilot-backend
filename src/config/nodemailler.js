const nodemailer = require('nodemailer');
require('dotenv').config();

const fromAddress = {
  name: process.env.MAIL_FROM_NAME || 'File Plot',
  address: process.env.MAIL_FROM_ADDRESS || 'noreply@localhost',
};

const mailPort = parseInt(process.env.MAIL_PORT || '587', 10);
const mailHost = process.env.MAIL_HOST || 'localhost';
const useTls = process.env.MAIL_SECURE === 'true' || mailPort === 465;
const isLocalMail = mailHost === 'localhost' || mailHost === '127.0.0.1';

const transporter = nodemailer.createTransport({
  host: mailHost,
  port: mailPort,
  secure: useTls,
  auth: process.env.MAIL_USERNAME
    ? {
        user: process.env.MAIL_USERNAME,
        pass: process.env.MAIL_PASSWORD || process.env.MAIL_PASS,
      }
    : undefined,
  // Gmail / real SMTP on 587 needs STARTTLS — never ignore TLS for remote hosts
  requireTLS: !isLocalMail && !useTls,
  ignoreTLS: isLocalMail,
});

if (process.env.MAIL_HOST) {
  transporter.verify((err) => {
    if (err) {
      console.warn('Email server not ready:', err.message);
    } else {
      console.log('Email server is ready');
    }
  });
}

const emailConfig = { from: fromAddress };

module.exports = transporter;
module.exports.emailConfig = emailConfig;
