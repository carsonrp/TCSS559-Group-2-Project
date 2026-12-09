let transporter;

export function isConfigured() {
  return Boolean(
    process.env.SMTP_HOST &&
    process.env.SMTP_PORT &&
    process.env.SMTP_USER &&
    process.env.SMTP_PASSWORD &&
    process.env.SMTP_FROM
  );
}

export async function sendEmail({ email, meetingTitle, type }) {
  if (!isConfigured()) {
    throw new Error('SMTP is not configured');
  }
  const { default: nodemailer } = await import('nodemailer');
  transporter ??= nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT),
    secure: Number(process.env.SMTP_PORT) === 465,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD },
  });
  return transporter.sendMail({
    from: process.env.SMTP_FROM,
    to: email,
    subject: `MeetingLoop: ${type} - ${meetingTitle}`,
    text: `You have a notification for "${meetingTitle}": ${type}.`,
  });
}

export default { isConfigured, sendEmail };
