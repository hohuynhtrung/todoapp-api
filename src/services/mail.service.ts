import nodemailer, { type Transporter } from "nodemailer";
import { env } from "../config/env.js";

const HTML_ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};
const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => HTML_ESCAPES[c]);

let transporterPromise: Promise<Transporter> | null = null;

// "Todoapp <a@b.com>" -> { name, email }
function parseSender(from: string) {
  const match = from.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/);
  return match
    ? { name: match[1].trim() || undefined, email: match[2].trim() }
    : { email: from.trim() };
}

// Render gói Free chặn cổng SMTP 25/465/587, nên gửi qua HTTPS (cổng 443) bằng API của Brevo
async function sendViaBrevo(to: string, subject: string, html: string) {
  const res = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: {
      "api-key": env.BREVO_API_KEY as string,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({
      sender: parseSender(env.MAIL_FROM),
      to: [{ email: to }],
      subject,
      htmlContent: html,
    }),
  });
  if (!res.ok) throw new Error(`Brevo ${res.status}: ${await res.text()}`);
}

// Có SMTP_HOST thì dùng SMTP thật, không có thì dùng Ethereal (hộp thư giả để test)
function getTransporter() {
  transporterPromise ??= (async () => {
    if (env.SMTP_HOST) {
      return nodemailer.createTransport({
        host: env.SMTP_HOST,
        port: env.SMTP_PORT,
        secure: env.SMTP_PORT === 465,
        auth: env.SMTP_USER
          ? { user: env.SMTP_USER, pass: env.SMTP_PASS }
          : undefined,
      });
    }
    const acc = await nodemailer.createTestAccount();
    return nodemailer.createTransport({
      host: acc.smtp.host,
      port: acc.smtp.port,
      secure: acc.smtp.secure,
      auth: { user: acc.user, pass: acc.pass },
    });
  })().catch((err) => {
    transporterPromise = null; // lỗi thì cho phép thử lại lần sau
    throw err;
  });
  return transporterPromise;
}

// Gọi khi server khởi động để biết ngay cấu hình mail đúng hay sai
export async function verifyMailConnection() {
  if (!env.SMTP_HOST) {
    console.log(
      "[mail] Chưa cấu hình SMTP_HOST → dùng Ethereal (email giả, chỉ để test)",
    );
    return;
  }
  try {
    await (await getTransporter()).verify();
    console.log(`[mail] Kết nối SMTP ${env.SMTP_HOST} thành công`);
  } catch (err) {
    console.error("[mail] Không kết nối được SMTP:", (err as Error).message);
  }
}

async function sendMail(
  to: string,
  subject: string,
  html: string,
  text: string,
) {
  if (env.BREVO_API_KEY) return sendViaBrevo(to, subject, html);
  const transporter = await getTransporter();
  const info = await transporter.sendMail({
    from: env.MAIL_FROM,
    to,
    subject,
    html,
    text,
  });
  const preview = nodemailer.getTestMessageUrl(info);
  if (preview) console.log(`[mail] Xem email tại: ${preview}`);
  else console.log(`[mail] Đã gửi "${subject}" tới ${to}`);
}

// Chỉ in token ra console khi dev và đang dùng Ethereal
const logDevToken = (kind: string, token: string, link: string) => {
  if (env.NODE_ENV !== "production" && !env.SMTP_HOST) {
    console.log(`[dev] ${kind} token: ${token}\n[dev] link: ${link}`);
  }
};

const template = (name: string, text: string, label: string, link: string) => `
  <div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;color:#202020">
    <h2 style="color:#dc4c3e">Todoapp</h2>
    <p>Xin chào ${escapeHtml(name)},</p>
    <p>${text}</p>
    <p>
      <a href="${link}" style="display:inline-block;background:#dc4c3e;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none">${label}</a>
    </p>
    <p style="color:#666;font-size:12px">Nếu nút không bấm được, hãy mở liên kết sau:<br>${link}</p>
    <p style="color:#666;font-size:12px">Nếu bạn không thực hiện yêu cầu này, hãy bỏ qua email.</p>
  </div>`;

export async function sendVerificationEmail(
  to: string,
  name: string,
  rawToken: string,
) {
  const link = `${env.CLIENT_URL}/auth/verify-email?token=${rawToken}`;
  logDevToken("verify", rawToken, link);
  const text = "Nhấn nút bên dưới để xác thực email (hết hạn sau 24 giờ).";
  await sendMail(
    to,
    "Xác thực email của bạn",
    template(name, text, "Xác thực email", link),
    `${text}\n${link}`,
  );
}

export async function sendPasswordResetEmail(
  to: string,
  name: string,
  rawToken: string,
) {
  const link = `${env.CLIENT_URL}/auth/reset-password?token=${rawToken}`;
  logDevToken("reset", rawToken, link);
  const text = "Nhấn nút bên dưới để đặt lại mật khẩu (hết hạn sau 1 giờ).";
  await sendMail(
    to,
    "Đặt lại mật khẩu",
    template(name, text, "Đặt lại mật khẩu", link),
    `${text}\n${link}`,
  );
}

export type ReminderMailItem = { title: string; body: string };

// Email nhắc việc: một hoặc nhiều mốc nhắc gộp trong một thư
export async function sendReminderEmail(
  to: string,
  name: string,
  items: ReminderMailItem[],
) {
  const openUrl = `${env.CLIENT_URL}/app/today`;
  const settingsUrl = `${env.CLIENT_URL}/app/settings`;

  const first = items[0].title.slice(0, 120);
  const subject =
    items.length === 1
      ? `Reminder: ${first}`
      : `${items.length} task reminders`;
  const intro =
    items.length === 1 ? "Here’s your reminder:" : "Here are your reminders:";

  const rows = items
    .map(
      (i) =>
        `<li style="margin:0 0 10px"><strong>${escapeHtml(i.title)}</strong><br><span style="color:#666;font-size:13px">${escapeHtml(i.body)}</span></li>`,
    )
    .join("");

  const html = `
  <div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;color:#202020">
    <h2 style="color:#dc4c3e">Todoapp</h2>
    <p>Hi ${escapeHtml(name)},</p>
    <p>${intro}</p>
    <ul style="padding-left:18px">${rows}</ul>
    <p>
      <a href="${openUrl}" style="display:inline-block;background:#dc4c3e;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none">Open Todoapp</a>
    </p>
    <p style="color:#666;font-size:12px">You’re getting this email because email reminders are turned on. <a href="${settingsUrl}">Turn them off in Settings</a>.</p>
  </div>`;

  const text = `Hi ${name},\n\n${intro}\n${items.map((i) => `- ${i.title} (${i.body})`).join("\n")}\n\nOpen Todoapp: ${openUrl}\nTurn off email reminders: ${settingsUrl}`;

  await sendMail(to, subject, html, text);
}

// Email mời người dùng do admin gửi
export async function sendInvitationEmail(
  to: string,
  inviterName: string,
  roleName: string,
  link: string,
) {
  const subject = `${inviterName} invited you to Todoapp`;
  const html = `
  <div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;color:#202020">
    <h2 style="color:#dc4c3e">Todoapp</h2>
    <p><strong>${escapeHtml(inviterName)}</strong> invited you to join Todoapp as <strong>${escapeHtml(roleName)}</strong>.</p>
    <p>
      <a href="${link}" style="display:inline-block;background:#dc4c3e;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none">Set your password</a>
    </p>
    <p style="color:#666;font-size:12px">This link works for 7 days. If you weren’t expecting this invitation, you can ignore this email.</p>
  </div>`;
  const text = `${inviterName} invited you to join Todoapp as ${roleName}.\nSet your password (valid for 7 days): ${link}`;
  await sendMail(to, subject, html, text);
}
