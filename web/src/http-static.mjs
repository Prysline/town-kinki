import { readFileSync, existsSync } from "node:fs";
import { resolve, extname, sep } from "node:path";
import {HttpError} from "./http-json.mjs";

export function createStaticFileSender(STATIC_ROOT) {
function safeFile(res, dir, requestPath, prefix) {
  let target;
  try { target = resolve(dir, decodeURIComponent(requestPath.slice(prefix.length))); }
  catch { throw new HttpError(400, "無效的檔案路徑"); }
  if (!target.startsWith(dir + sep)) throw new HttpError(404, "找不到檔案");
  const type = {
    ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8", ".gif": "image/gif",
    ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
    ".webp": "image/webp"
  }[extname(target).toLowerCase()];
  if (!type || !existsSync(target)) throw new HttpError(404, "找不到檔案");
  res.writeHead(200, {
    "Content-Type": type, "X-Content-Type-Options": "nosniff",
    // Unversioned HTML/JS/CSS must not be reused across game updates.
    // Legacy artwork keeps its existing serving policy.
    ...(dir===STATIC_ROOT&&[".html",".js",".css"].includes(extname(target).toLowerCase())?{"Cache-Control":"no-store"}:{}),
    "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: https:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"
  });
  res.end(readFileSync(target));
}
  return safeFile;
}
