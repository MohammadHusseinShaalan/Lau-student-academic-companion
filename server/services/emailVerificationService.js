import nodemailer from "nodemailer";

const OUTLOOK_SCOPE = "offline_access https://outlook.office.com/SMTP.Send";
let cachedAccessToken = "";
let cachedAccessTokenExpiresAt = 0;

function getSmtpSettings() {
  const host = process.env.SMTP_HOST || "smtp-mail.outlook.com";
  const port = Number(process.env.SMTP_PORT || 587);
  const user = String(process.env.SMTP_USER || "").trim();
  const from = String(process.env.SMTP_FROM || user).trim();
  const authType = String(process.env.SMTP_AUTH_TYPE || "oauth2").toLowerCase();

  if (!user || !from) {
    throw new Error("Set SMTP_USER and SMTP_FROM to the sending Outlook address.");
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("SMTP_PORT must be a valid port number.");
  }
  if (authType !== "oauth2" && authType !== "password") {
    throw new Error("SMTP_AUTH_TYPE must be oauth2 or password.");
  }

  return {
    host,
    port,
    secure: process.env.SMTP_SECURE === "true" ||
      (process.env.SMTP_SECURE !== "false" && port === 465),
    user,
    from,
    authType
  };
}

async function getOutlookAccessToken() {
  const clientId = String(process.env.SMTP_OAUTH_CLIENT_ID || "").trim();
  const refreshToken = String(process.env.SMTP_OAUTH_REFRESH_TOKEN || "").trim();
  const tenant = String(process.env.SMTP_OAUTH_TENANT || "consumers").trim();

  if (!clientId || !refreshToken) {
    throw new Error("Set SMTP_OAUTH_CLIENT_ID and SMTP_OAUTH_REFRESH_TOKEN for Outlook OAuth2.");
  }
  if (!/^[a-zA-Z0-9.-]+$/.test(tenant)) {
    throw new Error("SMTP_OAUTH_TENANT must be a tenant name or ID.");
  }
  if (cachedAccessToken && Date.now() < cachedAccessTokenExpiresAt - 60_000) {
    return cachedAccessToken;
  }

  const tokenResponse = await fetch(
    `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: clientId,
        grant_type: "refresh_token",
        refresh_token: refreshToken,
        scope: OUTLOOK_SCOPE
      })
    }
  );
  const tokenData = await tokenResponse.json().catch(() => ({}));

  if (!tokenResponse.ok || !tokenData.access_token) {
    throw new Error(`Microsoft OAuth token request failed (${tokenData.error || tokenResponse.status}).`);
  }

  cachedAccessToken = tokenData.access_token;
  cachedAccessTokenExpiresAt = Date.now() + Number(tokenData.expires_in || 3600) * 1000;
  return cachedAccessToken;
}

export async function sendVerificationEmail(email, code) {
  const settings = getSmtpSettings();
  const auth = settings.authType === "oauth2"
    ? {
        type: "OAuth2",
        user: settings.user,
        accessToken: await getOutlookAccessToken()
      }
    : {
        user: settings.user,
        pass: process.env.SMTP_PASSWORD || ""
      };

  if (settings.authType === "password" && !auth.pass) {
    throw new Error("Set SMTP_PASSWORD when SMTP_AUTH_TYPE=password.");
  }

  const transporter = nodemailer.createTransport({
    host: settings.host,
    port: settings.port,
    secure: settings.secure,
    auth
  });
  const result = await transporter.sendMail({
    from: settings.from,
    to: email,
    subject: "Verify your student account",
    text: `Your verification code is ${code}.\n\nIt expires in 10 minutes. If you did not request this code, you can ignore this email.`
  });
  const acceptedRecipients = (result.accepted || []).map((recipient) =>
    String(recipient).trim().toLowerCase()
  );

  if (!acceptedRecipients.includes(email.trim().toLowerCase())) {
    throw new Error("The SMTP server did not accept the verification email recipient.");
  }

  console.info("Verification email accepted by SMTP server.", result.messageId);
}
