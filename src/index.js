
import {
  generateRegistrationOptions,
  verifyRegistrationResponse,
  generateAuthenticationOptions,
  verifyAuthenticationResponse
} from "@simplewebauthn/server";

import { createRemoteJWKSet, jwtVerify } from "jose";

const RP_ID = "ym816290-ui.github.io";
const RP_NAME = "FuelConnect Nigeria";
const ORIGIN = "https://ym816290-ui.github.io";
const PROJECT_ID = "fuelconnect-nigeria";

const GOOGLE_KEYS = createRemoteJWKSet(
  new URL("https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com")
);

const corsHeaders = {
  "Access-Control-Allow-Origin": ORIGIN,
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
  "Content-Type": "application/json"
};

function reply(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: corsHeaders
  });
}

function decodeBase64(value) {
  const binary = atob(value);
  return Uint8Array.from(binary, c => c.charCodeAt(0));
}

function encodeBase64(value) {
  let binary = "";
  for (const byte of value) binary += String.fromCharCode(byte);
  return btoa(binary);
}

async function getUser(request) {
  const header = request.headers.get("Authorization") || "";
  if (!header.startsWith("Bearer ")) {
    throw new Error("Please sign in first.");
  }
  function requireRecentAuthentication(user) {
  const now = Math.floor(Date.now() / 1000);

  if (
    !Number.isInteger(user.authTime) ||
    now - user.authTime > 300 ||
    user.authTime > now + 60
  ) {
    throw new Error(
      "Please sign in again before deleting your account."
    );
  }
}

  const token = header.slice(7);

  const { payload } = await jwtVerify(token, GOOGLE_KEYS, {
    issuer: `https://securetoken.google.com/${PROJECT_ID}`,
    audience: PROJECT_ID
  });

  if (!payload.sub) throw new Error("Invalid user account.");

  return {
  uid: payload.sub,
  email: payload.email || "FuelConnect user",
  authTime: payload.auth_time
};
}

async function saveChallenge(db, userId, challenge, purpose) {
  const id = crypto.randomUUID();
  const expiresAt = Math.floor(Date.now() / 1000) + 300;

  await db.prepare(
    `INSERT INTO passkey_challenges
     (id, user_id, challenge, purpose, expires_at)
     VALUES (?, ?, ?, ?, ?)`
  ).bind(id, userId, challenge, purpose, expiresAt).run();

  return id;
}

async function takeChallenge(db, id, userId, purpose) {
  const row = await db.prepare(
    `SELECT challenge, expires_at FROM passkey_challenges
     WHERE id = ? AND user_id = ? AND purpose = ?`
  ).bind(id, userId, purpose).first();

  await db.prepare(
    "DELETE FROM passkey_challenges WHERE id = ?"
  ).bind(id).run();

  if (!row || row.expires_at < Math.floor(Date.now() / 1000)) {
    throw new Error("Challenge expired. Please try again.");
  }

  return row.challenge;
}
async function createPasskeySession(db, userId) {
  const token = crypto.randomUUID() + crypto.randomUUID();

  const hashBuffer = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(token)
  );

  const tokenHash = Array.from(new Uint8Array(hashBuffer))
    .map(byte => byte.toString(16).padStart(2, "0"))
    .join("");

  const now = Math.floor(Date.now() / 1000);
  const expiresAt = now + 300;

  await db.prepare(
    `INSERT INTO passkey_sessions
     (token_hash, user_id, expires_at, created_at)
     VALUES (?, ?, ?, ?)`
  ).bind(tokenHash, userId, expiresAt, now).run();

  return { token, expiresAt };
}

async function handleRequest(request, env) {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  const url = new URL(request.url);

  if (url.pathname === "/health") {
    return reply({ status: "ok", service: "FuelConnect Passkeys" });
  }

  if (request.method !== "POST") {
    return reply({ error: "Method not allowed." }, 405);
  }

  const user = await getUser(request);
  const db = env.PASSKEYS_DB;
    if (url.pathname === "/session/verify") {
    const body = await request.json();
    const token = body.sessionToken;

    if (!token || typeof token !== "string") {
      return reply({ error: "Session token is required." }, 401);
    }

    const hashBuffer = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(token)
    );

    const tokenHash = Array.from(new Uint8Array(hashBuffer))
      .map(byte => byte.toString(16).padStart(2, "0"))
      .join("");

    const session = await db.prepare(
      `SELECT user_id, expires_at
       FROM passkey_sessions
       WHERE token_hash = ? AND user_id = ?`
    ).bind(tokenHash, user.uid).first();

    if (!session || session.expires_at < Math.floor(Date.now() / 1000)) {
      return reply({ verified: false, error: "Session expired." }, 401);
    }

    return reply({ verified: true, message: "Session verified." });
  }

  if (url.pathname === "/register/options") {
    const options = await generateRegistrationOptions({
      rpName: RP_NAME,
      rpID: RP_ID,
      userID: new TextEncoder().encode(user.uid),
      userName: user.email,
      userDisplayName: user.email,
      attestationType: "none",
      authenticatorSelection: {
        residentKey: "preferred",
        userVerification: "required"
      },
      excludeCredentials: (
        await db.prepare(
          "SELECT credential_id, transports FROM passkeys WHERE user_id = ?"
        ).bind(user.uid).all()
      ).results.map(item => ({
        id: item.credential_id,
        transports: item.transports ? JSON.parse(item.transports) : []
      }))
    });

    const challengeId = await saveChallenge(
      db, user.uid, options.challenge, "register"
    );

    return reply({ options, challengeId });
  }

  if (url.pathname === "/register/verify") {
    const body = await request.json();
    const expectedChallenge = await takeChallenge(
      db, body.challengeId, user.uid, "register"
    );

    const verification = await verifyRegistrationResponse({
      response: body.response,
      expectedChallenge,
      expectedOrigin: ORIGIN,
      expectedRPID: RP_ID,
      requireUserVerification: true
    });

    if (!verification.verified || !verification.registrationInfo) {
      return reply({ error: "Passkey verification failed." }, 400);
    }

    const credential = verification.registrationInfo.credential;

    await db.prepare(
      `INSERT OR REPLACE INTO passkeys
       (credential_id, user_id, public_key, sign_count, transports, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).bind(
      credential.id,
      user.uid,
      encodeBase64(credential.publicKey),
      credential.counter,
      JSON.stringify(credential.transports || []),
      Math.floor(Date.now() / 1000)
    ).run();

    return reply({ verified: true, message: "Passkey registered." });
  }

  if (url.pathname === "/authenticate/options") {
    const rows = await db.prepare(
      "SELECT credential_id, transports FROM passkeys WHERE user_id = ?"
    ).bind(user.uid).all();

    if (!rows.results.length) {
      return reply({ error: "No passkey registered for this account." }, 404);
    }

    const options = await generateAuthenticationOptions({
      rpID: RP_ID,
      userVerification: "required",
      allowCredentials: rows.results.map(item => ({
        id: item.credential_id,
        transports: item.transports ? JSON.parse(item.transports) : []
      }))
    });

    const challengeId = await saveChallenge(
      db, user.uid, options.challenge, "authenticate"
    );

    return reply({ options, challengeId });
  }

  if (url.pathname === "/authenticate/verify") {
    const body = await request.json();
    const expectedChallenge = await takeChallenge(
      db, body.challengeId, user.uid, "authenticate"
    );

    const credentialId = body.response?.id;
    const stored = await db.prepare(
      `SELECT credential_id, public_key, sign_count, transports
       FROM passkeys WHERE credential_id = ? AND user_id = ?`
    ).bind(credentialId, user.uid).first();

    if (!stored) {
      return reply({ error: "Passkey not found." }, 404);
    }

    const verification = await verifyAuthenticationResponse({
      response: body.response,
      expectedChallenge,
      expectedOrigin: ORIGIN,
      expectedRPID: RP_ID,
      credential: {
        id: stored.credential_id,
        publicKey: decodeBase64(stored.public_key),
        counter: stored.sign_count,
        transports: stored.transports ? JSON.parse(stored.transports) : []
      },
      requireUserVerification: true
    });

    if (!verification.verified) {
      return reply({ error: "Passkey authentication failed." }, 401);
    }

    await db.prepare(
      "UPDATE passkeys SET sign_count = ? WHERE credential_id = ?"
    ).bind(
      verification.authenticationInfo.newCounter,
      stored.credential_id
    ).run();

    const session = await createPasskeySession(db, user.uid);

return reply({
  verified: true,
  message: "Passkey accepted.",
  sessionToken: session.token,
  expiresAt: session.expiresAt
});
  }

  return reply({ error: "Route not found." }, 404);
}

export default {
  async fetch(request, env) {
    try {
      return await handleRequest(request, env);
    } catch (error) {
      return reply({
        error: error.message || "An unexpected error occurred."
      }, 400);
    }
  }
};
