const REGISTRATION_OTP_TEMPLATE = `
  <p>Hi {{name}},</p>
  <p>Your verification code is: <strong>{{otp}}</strong></p>
  <p>This code expires in 10 minutes.</p>
`;

const PASSWORD_RESET_OTP_TEMPLATE = `
  <p>Hi {{name}},</p>
  <p>Your password reset code is: <strong>{{otp}}</strong></p>
  <p>This code expires in 10 minutes.</p>
`;

function fillEmailTemplate(template, vars) {
  return Object.entries(vars).reduce(
    (html, [key, value]) => html.replace(new RegExp(`{{${key}}}`, 'g'), value ?? ''),
    template
  );
}

module.exports = {
  fillEmailTemplate,
  REGISTRATION_OTP_TEMPLATE,
  PASSWORD_RESET_OTP_TEMPLATE,
};
