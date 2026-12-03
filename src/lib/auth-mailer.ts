import nodemailer from "nodemailer";
import { logger } from "./logger";
import { getAssistantName, getOwnerName } from "./mentions";

export interface OtpDeliveryResult {
  sentViaEmail: boolean;
  /** Internal failure reason. Logged server-side only, never returned to the browser. */
  error?: string;
}

function otpEmailHtml(code: string, assistantName: string, ownerName: string): string {
  return `
        <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #0b141a; color: #e9edef; padding: 32px; border-radius: 16px; max-width: 480px; margin: 0 auto;">
          <div style="font-size: 13px; color: #00a884; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase;">${assistantName} · Owner-Only Access</div>
          <h2 style="margin: 8px 0 12px; color: #ffffff; font-size: 20px;">Your Login Code</h2>
          <p style="margin: 0 0 20px; color: #8696a0; font-size: 14px; line-height: 1.5;">
            Hey ${ownerName}, enter this 6-digit code to unlock your ${assistantName} WhatsApp Command Center:
          </p>
          <div style="background: #111b21; border: 1px solid #00a884; border-radius: 12px; padding: 18px; text-align: center; font-size: 32px; font-weight: 800; letter-spacing: 0.25em; color: #00a884;">
            ${code}
          </div>
          <p style="margin: 20px 0 0; color: #8696a0; font-size: 12px;">
            Expires in 10 minutes • Single-use • If this wasn't you, ignore this email.
          </p>
        </div>
      `;
}

/** Sends the login OTP over Gmail SMTP. In development without SMTP it logs the code instead. */
export async function sendOtpEmail(toEmail: string, code: string): Promise<OtpDeliveryResult> {
  const smtpUser = process.env.SMTP_USER || process.env.MAIL_USERNAME;
  const smtpPass = process.env.SMTP_PASS || process.env.MAIL_PASSWORD;
  const assistantName = getAssistantName();
  const ownerName = getOwnerName();

  if (!smtpUser || !smtpPass) {
    if (process.env.NODE_ENV !== "production") {
      logger.info("IraAuth", "Dev login OTP generated", { code });
      return { sentViaEmail: false };
    }
    return { sentViaEmail: false, error: "SMTP credentials not configured" };
  }

  try {
    const transporter = nodemailer.createTransport({
      service: "gmail",
      auth: { user: smtpUser, pass: smtpPass },
    });
    await transporter.sendMail({
      from: `"${assistantName} · ${ownerName}'s Assistant" <${smtpUser}>`,
      to: toEmail,
      subject: `${code} — Your ${assistantName} Dashboard Login Code`,
      text: `Hey ${ownerName},\n\nYour one-time login code for ${assistantName} Command Center is:\n\n${code}\n\nThis code expires in 10 minutes. If you did not request this, simply ignore this email.\n\n— ${assistantName}, ${ownerName}'s Assistant`,
      html: otpEmailHtml(code, assistantName, ownerName),
    });
    return { sentViaEmail: true };
  } catch (err) {
    logger.error("IraAuth", "Failed to send OTP email", err);
    return { sentViaEmail: false, error: err instanceof Error ? err.message : String(err) };
  }
}
