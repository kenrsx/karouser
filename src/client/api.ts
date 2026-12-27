let base = "";
/** Set by the company shell: every address below belongs to that company. */
export const setCompany = (id: string) => {
  base = `/c/${id}`;
};
export const companyUrl = (path: string) => `${base}${path}`;

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  const body = await response.json().catch(() => undefined);
  if (!response.ok) throw new Error(body?.errors?.join("\n") ?? body?.error ?? `Request failed (${response.status})`);
  // A slow reply has already answered 200 by the time something goes wrong.
  if (body === undefined || body?.error) throw new Error(body?.error ?? "The reply was interrupted");
  return body as T;
}

const json = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

export const api = <T,>(path: string, init?: RequestInit) => request<T>(companyUrl(path), init);
export const send = <T,>(method: "POST" | "PUT", path: string, body: unknown, signal?: AbortSignal) =>
  api<T>(path, { ...json(method, body), signal });
/** For the workspace itself: companies and migration. */
export const root = <T,>(path: string, method?: "POST" | "PUT" | "DELETE", body?: unknown) =>
  request<T>(path, method ? json(method, body) : undefined);

/** For backups: a file from elsewhere is sent as the raw request body. */
export const sendBackup = <T,>(path: string, file?: File) =>
  request<T>(path, { method: "POST", headers: file && { "Content-Type": "application/octet-stream" }, body: file });

export function upload<T>(path: string, fields: Record<string, string | File>): Promise<T> {
  const body = new FormData();
  for (const [key, value] of Object.entries(fields)) body.set(key, value);
  return api<T>(path, { method: "POST", body });
}
