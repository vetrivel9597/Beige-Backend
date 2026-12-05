const nodemailer = require("nodemailer");

const replaceVariables = (content, variables = {}) => {
  return content.replace(/\{\{\s*([^}]+)\s*\}\}/g, (match, key) => {
    const value = variables[key.trim()];
    return value !== undefined && value !== null ? String(value) : "";
  });
};

const getEmailTransporter = () => {
  if (
    !process.env.SMTP_HOST ||
    !process.env.SMTP_USER ||
    !process.env.SMTP_PASSWORD
  ) {
    throw new Error("SMTP configuration is missing");
  }

  return nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 587),
    secure: process.env.SMTP_SECURE === "true",
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASSWORD,
    },
  });
};

const sendNotification = async ({
  template,
  recipient,
  variables = {},
}) => {
  const subject = replaceVariables(template.subject || "", variables);
  const message = replaceVariables(template.body, variables);

  if (template.channel === "EMAIL") {
    const transporter = getEmailTransporter();

    const result = await transporter.sendMail({
      from: process.env.SMTP_FROM || process.env.SMTP_USER,
      to: recipient,
      subject,
      text: message,
    });

    return {
      status: "SENT",
      message,
      subject,
      providerMessageId: result.messageId || "",
    };
  }

  if (template.channel === "SMS") {
    throw new Error(
      "SMS provider is not configured. Connect your DLT-approved SMS provider."
    );
  }

  if (template.channel === "WHATSAPP") {
    throw new Error(
      "WhatsApp provider is not configured. Connect your Meta-approved WhatsApp provider."
    );
  }

  throw new Error("Unsupported notification channel");
};

module.exports = {
  replaceVariables,
  sendNotification,
};