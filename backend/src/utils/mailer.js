// Sends email over SMTP (Gmail by default). Without SMTP settings nothing is
// sent: in development the message is printed to this terminal instead, so
// the flow can still be tried.
import nodemailer from "nodemailer";

// Kept in one object so tests can replace it.
export const mailer = {
  async send({ to, subject, text }) {
    const { SMTP_USER, SMTP_PASS, SMTP_HOST, SMTP_PORT, MAIL_FROM, NODE_ENV } = process.env;
    if (!SMTP_USER || !SMTP_PASS) {
      if (NODE_ENV === "production") throw new Error("Email is not configured (SMTP_USER, SMTP_PASS)");
      console.log(`\n--- Email not configured, would have sent ---\nTo: ${to}\nSubject: ${subject}\n\n${text}\n---\n`);
      return;
    }
    const port = Number(SMTP_PORT) || 465;
    const transport = nodemailer.createTransport({
      host: SMTP_HOST || "smtp.gmail.com",
      port,
      secure: port === 465,
      auth: { user: SMTP_USER, pass: SMTP_PASS },
    });
    await transport.sendMail({ from: MAIL_FROM || `RentAny <${SMTP_USER}>`, to, subject, text });
  },
};
