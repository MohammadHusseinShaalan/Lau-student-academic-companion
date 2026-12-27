import "dotenv/config";

const clientId = String(process.env.SMTP_OAUTH_CLIENT_ID || "").trim();
const tenant = String(process.env.SMTP_OAUTH_TENANT || "consumers").trim();
const scope = "offline_access https://outlook.office.com/SMTP.Send";

if (!clientId) {
  console.error("Set SMTP_OAUTH_CLIENT_ID in .env before running this setup.");
  process.exit(1);
}
if (!/^[a-zA-Z0-9.-]+$/.test(tenant)) {
  console.error("SMTP_OAUTH_TENANT must be a tenant name or ID.");
  process.exit(1);
}

const tokenEndpoint = `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`;
const deviceResponse = await fetch(
  `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/devicecode`,
  {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: clientId, scope })
  }
);
const deviceData = await deviceResponse.json().catch(() => ({}));

if (!deviceResponse.ok || !deviceData.device_code) {
  console.error(`Unable to start Microsoft sign-in (${deviceData.error || deviceResponse.status}).`);
  process.exit(1);
}

console.log(deviceData.message);
const expiresAt = Date.now() + Number(deviceData.expires_in || 900) * 1000;
let interval = Number(deviceData.interval || 5);

while (Date.now() < expiresAt) {
  await new Promise((resolve) => setTimeout(resolve, interval * 1000));

  const tokenResponse = await fetch(tokenEndpoint, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId,
      grant_type: "urn:ietf:params:oauth:grant-type:device_code",
      device_code: deviceData.device_code
    })
  });
  const tokenData = await tokenResponse.json().catch(() => ({}));

  if (tokenResponse.ok && tokenData.refresh_token) {
    console.log("\nSign-in complete. Add this line to your private .env file:");
    console.log(`SMTP_OAUTH_REFRESH_TOKEN=${tokenData.refresh_token}`);
    process.exit(0);
  }

  if (tokenData.error === "authorization_pending") continue;
  if (tokenData.error === "slow_down") {
    interval += 5;
    continue;
  }

  console.error(`Microsoft sign-in failed (${tokenData.error || tokenResponse.status}).`);
  process.exit(1);
}

console.error("Microsoft sign-in timed out. Run the command again to request a new code.");
process.exit(1);
