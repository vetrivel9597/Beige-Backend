const nodemailer = require("nodemailer");


let transporter;

const getTransporter = () => {
    if (transporter) return transporter;

    const port = Number(process.env.SMTP_PORT) || 587;

    transporter = nodemailer.createTransport({
        host: process.env.SMTP_HOST,
        port,
        secure: String(process.env.SMTP_SECURE).toLowerCase() === "true",
        auth: {
            user: process.env.SMTP_USER,
            pass: process.env.SMTP_PASSWORD,
        },
    });

    return transporter;
};

const htmlToText = (html = "") =>
    html
        .replace(/<style[\s\S]*?<\/style>/gi, "")
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
        .trim();


const sendEmail = async ({ to, subject, html, text }) => {
    if (!to) throw new Error("sendEmail: 'to' is required");

    if (!process.env.SMTP_HOST || !process.env.SMTP_USER || !process.env.SMTP_PASSWORD) {
        throw new Error(
            "sendEmail: SMTP_HOST, SMTP_USER and SMTP_PASSWORD must be set in .env"
        );
    }

    return getTransporter().sendMail({
        from: process.env.SMTP_FROM || process.env.SMTP_USER,
        to,
        subject,
        html,
        text: text || htmlToText(html),
    });
};

module.exports = sendEmail;