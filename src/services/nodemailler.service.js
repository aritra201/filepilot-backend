const transporter = require('../config/nodemailler');
const { emailConfig } = require('../config/nodemailler');
const {
  fillEmailTemplate,
  REGISTRATION_OTP_TEMPLATE,
  PASSWORD_RESET_OTP_TEMPLATE,
} = require('../utils/emailTemplete');

const sendRegistrationOtpEmail = async (email, name, otp) => {
  await transporter.sendMail({
    from: emailConfig.from,
    to: email,
    subject: 'Verify your email — File Plot',
    html: fillEmailTemplate(REGISTRATION_OTP_TEMPLATE, { name, otp }),
  });
};

const sendPasswordResetOtpEmail = async (email, name, otp) => {
  await transporter.sendMail({
    from: emailConfig.from,
    to: email,
    subject: 'Password reset code — File Plot',
    html: fillEmailTemplate(PASSWORD_RESET_OTP_TEMPLATE, { name, otp }),
  });
};

module.exports = {
  sendRegistrationOtpEmail,
  sendPasswordResetOtpEmail,
};
