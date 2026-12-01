/**
 * GitHub OAuth Device Flow (https://docs.github.com/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps#device-flow).
 * Needs only the OAuth app's public client ID: no client secret and no server.
 * The OAuth app must have "Enable Device Flow" ticked in its settings.
 */

export const DEVICE_CODE_URL = 'https://github.com/login/device/code';
export const ACCESS_TOKEN_URL = 'https://github.com/login/oauth/access_token';
export const DEVICE_GRANT_TYPE = 'urn:ietf:params:oauth:grant-type:device_code';

export interface DeviceCodeResponse {
  deviceCode: string;
  userCode: string;
  verificationUri: string;
  expiresIn: number; // seconds
  interval: number; // seconds
}

export type PollOutcome =
  | { status: 'success'; token: string; scope: string }
  | { status: 'pending'; interval: number }
  | { status: 'expired'; error: string }
  | { status: 'denied'; error: string }
  | { status: 'error'; error: string };

const ERROR_MESSAGES: Record<string, string> = {
  device_flow_disabled:
    'Device Flow is not enabled for this OAuth app. Tick "Enable Device Flow" in the OAuth app settings on GitHub, then try again.',
  incorrect_client_credentials:
    'GitHub does not recognise the client ID this build was made with. Check VITE_GITHUB_CLIENT_ID and rebuild.',
  unsupported_grant_type: 'GitHub rejected the sign-in request (unsupported grant type).',
  incorrect_device_code: 'The sign-in code is no longer valid. Start the connection again.',
  expired_token: 'The sign-in code expired before it was approved. Start the connection again.',
  access_denied: 'Authorization was cancelled on GitHub.',
};

function describe(error: string, fallback?: string): string {
  return ERROR_MESSAGES[error] || fallback || `GitHub sign-in failed (${error}).`;
}

async function postForm(url: string, params: Record<string, string>): Promise<any> {
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams(params).toString(),
  });
  let json: any = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  if (!json) {
    throw new Error(`GitHub sign-in request failed with status ${res.status}.`);
  }
  return json;
}

export async function requestDeviceCode(clientId: string, scope: string): Promise<DeviceCodeResponse> {
  const json = await postForm(DEVICE_CODE_URL, { client_id: clientId, scope });
  if (json.error) {
    throw new Error(describe(json.error, json.error_description));
  }
  if (!json.device_code || !json.user_code || !json.verification_uri) {
    throw new Error('GitHub returned an incomplete device code response.');
  }
  return {
    deviceCode: String(json.device_code),
    userCode: String(json.user_code),
    verificationUri: String(json.verification_uri),
    expiresIn: Number(json.expires_in) || 900,
    interval: Math.max(5, Number(json.interval) || 5),
  };
}

export async function pollForToken(clientId: string, deviceCode: string, currentInterval: number): Promise<PollOutcome> {
  const json = await postForm(ACCESS_TOKEN_URL, {
    client_id: clientId,
    device_code: deviceCode,
    grant_type: DEVICE_GRANT_TYPE,
  });

  if (json.access_token) {
    return { status: 'success', token: String(json.access_token), scope: String(json.scope || '') };
  }

  switch (json.error) {
    case 'authorization_pending':
      return { status: 'pending', interval: currentInterval };
    case 'slow_down':
      // GitHub asks us to back off; it returns the new minimum interval.
      return { status: 'pending', interval: Math.max(currentInterval + 5, Number(json.interval) || 0) };
    case 'expired_token':
    case 'incorrect_device_code':
      return { status: 'expired', error: describe(json.error) };
    case 'access_denied':
      return { status: 'denied', error: describe(json.error) };
    default:
      return { status: 'error', error: describe(json.error || 'unknown_error', json.error_description) };
  }
}
