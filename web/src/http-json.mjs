export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export function sendJson(res, status, value) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"
  });
  res.end(JSON.stringify(value));
}

export async function readBody(req) {
  if (!(req.headers["content-type"] || "").startsWith("application/json")) {
    throw new HttpError(415, "只接受 JSON 請求");
  }
  let size = 0;
  const parts = [];
  for await (const part of req) {
    size += part.length;
    if (size > 16 * 1024) throw new HttpError(413, "資料超出長度限制");
    parts.push(part);
  }
  let data;
  try { data = JSON.parse(Buffer.concat(parts).toString("utf8")); }
  catch { throw new HttpError(400, "無效的 JSON 格式"); }
  if (typeof data !== "object" || !data || Array.isArray(data)) {
    throw new HttpError(400, "請提供 JSON 物件");
  }
  return data;
}
