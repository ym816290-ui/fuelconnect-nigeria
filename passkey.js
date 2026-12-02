
const PASSKEY_API = "https://fuelconnect-passkeys.ym816290.workers.dev";

function base64urlToBytes(value) {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64 + "=".repeat((4 - base64.length % 4) % 4);
  return Uint8Array.from(atob(padded), c => c.charCodeAt(0));
}

function bytesToBase64url(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  bytes.forEach(byte => binary += String.fromCharCode(byte));
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
}

async function passkeyRequest(path, user, body = {}) {
  const token = await user.getIdToken();

  const response = await fetch(PASSKEY_API + path, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": "Bearer " + token
    },
    body: JSON.stringify(body)
  });

  const data = await response.json();

  if (!response.ok) {
    throw new Error(data.error || "Passkey request failed.");
  }

  return data;
}

function serializeCredential(credential) {
  const response = credential.response;
  const result = {
    id: credential.id,
    rawId: bytesToBase64url(credential.rawId),
    type: credential.type,
    authenticatorAttachment: credential.authenticatorAttachment,
    clientExtensionResults: credential.getClientExtensionResults()
  };

  if (response.attestationObject) {
    result.response = {
      attestationObject: bytesToBase64url(response.attestationObject),
      clientDataJSON: bytesToBase64url(response.clientDataJSON),
      transports: response.getTransports ? response.getTransports() : []
    };
  } else {
    result.response = {
      authenticatorData: bytesToBase64url(response.authenticatorData),
      clientDataJSON: bytesToBase64url(response.clientDataJSON),
      signature: bytesToBase64url(response.signature),
      userHandle: response.userHandle
        ? bytesToBase64url(response.userHandle)
        : null
    };
  }

  return result;
}

export async function registerFuelConnectPasskey(user) {
  if (!window.PublicKeyCredential) {
    throw new Error("This browser does not support passkeys.");
  }

  const data = await passkeyRequest("/register/options", user);
  const options = data.options;

  options.challenge = base64urlToBytes(options.challenge);
  options.user.id = base64urlToBytes(options.user.id);

  options.excludeCredentials = (options.excludeCredentials || []).map(item => ({
    ...item,
    id: base64urlToBytes(item.id)
  }));

  const credential = await navigator.credentials.create({
    publicKey: options
  });

  if (!credential) throw new Error("Passkey registration cancelled.");

  const result = await passkeyRequest("/register/verify", user, {
    challengeId: data.challengeId,
    response: serializeCredential(credential)
  });

  return result;
}

export async function authenticateFuelConnectPasskey(user) {
  if (!window.PublicKeyCredential) {
    throw new Error("This browser does not support passkeys.");
  }

  const data = await passkeyRequest("/authenticate/options", user);
  const options = data.options;

  options.challenge = base64urlToBytes(options.challenge);

  options.allowCredentials = (options.allowCredentials || []).map(item => ({
    ...item,
    id: base64urlToBytes(item.id)
  }));

  const credential = await navigator.credentials.get({
    publicKey: options
  });

  if (!credential) throw new Error("Passkey authentication cancelled.");

  return await passkeyRequest("/authenticate/verify", user, {
    challengeId: data.challengeId,
    response: serializeCredential(credential)
  });
}
