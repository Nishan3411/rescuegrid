export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function check(r: Response): Promise<Response> {
  if (r.ok) return r;
  let message = `Request failed (${r.status})`;
  try {
    const body = await r.json();
    if (typeof body.detail === "string") message = body.detail;
    else if (Array.isArray(body.detail)) message = body.detail.map((d: { msg: string }) => d.msg).join("; ");
  } catch { /* the body was not JSON; keep the generic message */ }
  throw new ApiError(r.status, message);
}

async function call(url: string, init?: RequestInit): Promise<Response> {
  try {
    return await check(await fetch(url, { credentials: "same-origin", ...init }));
  } catch (e) {
    if (e instanceof ApiError) throw e;
    throw new ApiError(0, "The server cannot be reached. Check that it is running.");
  }
}

export const get = async <T,>(url: string): Promise<T> => (await call(url)).json();

export const send = async <T = { ok: boolean }>(method: "POST" | "PUT", url: string, body?: unknown): Promise<T> =>
  (await call(url, {
    method,
    headers: { "X-RescueGrid": "1", ...(body !== undefined && { "Content-Type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  })).json();

export const upload = async <T,>(url: string, form: FormData): Promise<T> =>
  (await call(url, { method: "POST", headers: { "X-RescueGrid": "1" }, body: form })).json();

export const buffer = async (url: string): Promise<ArrayBuffer> => (await call(url)).arrayBuffer();
