const DROPBOX_FILE_PATH = "/Privatekonomi/Budget.xlsm";

const DROPBOX_API_BASE = "https://api.dropboxapi.com/2";
const DROPBOX_CONTENT_BASE = "https://content.dropboxapi.com/2";

export interface DropboxCredentials {
  accessToken: string;
  refreshToken: string;
  appKey: string;
  appSecret: string;
}

export interface DropboxFile {
  data: Uint8Array;
  rev: string;
}

export interface DropboxDownloadResult extends DropboxFile {
  size: number;
}

export interface DropboxUploadResult {
  rev: string;
  size: number;
}

export class DropboxError extends Error {
  readonly code:
    | "invalid_credentials"
    | "rev_mismatch"
    | "auth_failed"
    | "network_error"
    | "dropbox_error";

  constructor(code: DropboxError["code"], message: string) {
    super(message);
    this.name = "DropboxError";
    this.code = code;
  }
}

function readCredentials(): DropboxCredentials {
  const accessToken = Deno.env.get("DROPBOX_ACCESS_TOKEN") ?? "";
  const refreshToken = Deno.env.get("DROPBOX_REFRESH_TOKEN");
  const appKey = Deno.env.get("DROPBOX_APP_KEY");
  const appSecret = Deno.env.get("DROPBOX_APP_SECRET");

  if (!refreshToken || !appKey || !appSecret) {
    throw new DropboxError(
      "invalid_credentials",
      "Saknar Dropbox-autentiseringsuppgifter i miljövariabler.",
    );
  }

  return { accessToken, refreshToken, appKey, appSecret };
}

async function refreshAccessToken(credentials: DropboxCredentials): Promise<string> {
  const response = await fetch("https://api.dropboxapi.com/oauth2/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: credentials.refreshToken,
      client_id: credentials.appKey,
      client_secret: credentials.appSecret,
    }),
  });

  if (!response.ok) {
    throw new DropboxError(
      "auth_failed",
      `Kunde inte förnya access token: ${response.status} ${response.statusText}`,
    );
  }

  const json = (await response.json()) as { access_token?: string };
  if (!json.access_token) {
    throw new DropboxError("auth_failed", "Inget access_token i svaret från Dropbox.");
  }

  return json.access_token;
}

async function withAuth(
  credentials: DropboxCredentials,
  action: (token: string) => Promise<Response>,
): Promise<Response> {
  let token = credentials.accessToken;
  if (!token) {
    token = await refreshAccessToken(credentials);
  }

  let response = await action(token);

  if (response.status === 401) {
    token = await refreshAccessToken(credentials);
    response = await action(token);
  }

  return response;
}

export async function downloadFile(
  credentials?: DropboxCredentials,
): Promise<DropboxDownloadResult> {
  const creds = credentials ?? readCredentials();

  const response = await withAuth(creds, (token) =>
    fetch(`${DROPBOX_CONTENT_BASE}/files/download`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Dropbox-API-Arg": JSON.stringify({ path: DROPBOX_FILE_PATH }),
      },
    }),
  );

  if (!response.ok) {
    throw new DropboxError(
      "dropbox_error",
      `Nedladdning misslyckades: ${response.status} ${response.statusText}`,
    );
  }

  const rev = response.headers.get("Dropbox-API-Result");
  let parsedRev = "";
  if (rev) {
    try {
      const parsed = JSON.parse(rev) as { rev?: string };
      parsedRev = parsed.rev ?? "";
    } catch {
      parsedRev = "";
    }
  }

  if (!parsedRev) {
    throw new DropboxError("dropbox_error", "Inget revisions-ID i Dropbox-svaret.");
  }

  const buffer = await response.arrayBuffer();
  const data = new Uint8Array(buffer);

  return { data, rev: parsedRev, size: data.length };
}

export async function uploadFile(
  data: Uint8Array,
  rev: string,
  credentials?: DropboxCredentials,
): Promise<DropboxUploadResult> {
  const creds = credentials ?? readCredentials();

  const response = await withAuth(creds, (token) =>
    fetch(`${DROPBOX_CONTENT_BASE}/files/upload`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/octet-stream",
        "Dropbox-API-Arg": JSON.stringify({
          path: DROPBOX_FILE_PATH,
          mode: { ".tag": "update", update: rev },
          autorename: false,
          mute: true,
        }),
      },
      body: data as BodyInit,
    }),
  );

  if (response.status === 409) {
    throw new DropboxError(
      "rev_mismatch",
      "Filens revision har ändrats sedan hämtningen. Skrivning avbröts.",
    );
  }

  if (!response.ok) {
    throw new DropboxError(
      "dropbox_error",
      `Uppladdning misslyckades: ${response.status} ${response.statusText}`,
    );
  }

  const json = (await response.json()) as { rev?: string; size?: number };
  if (!json.rev) {
    throw new DropboxError("dropbox_error", "Inget revisions-ID i Dropbox-svar vid uppladdning.");
  }

  return { rev: json.rev, size: json.size ?? data.length };
}
