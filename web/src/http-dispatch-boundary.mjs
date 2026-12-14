import {HttpError,sendJson} from "./http-json.mjs";

// Only called after all existing GET routes; readBody and identity stay in the dispatcher.
export function assertPostRequest(req){
  if (req.method !== "POST") throw new HttpError(404, "找不到指定的功能");
  const origin = req.headers.origin;
  if (origin) {
    let sameHost = false;
    try { sameHost = new URL(origin).host === req.headers.host; } catch {}
    if (!sameHost) throw new HttpError(403, "不允許跨來源操作");
  }
}

// Preserve original error precedence, including SQLite before HttpError.
export function sendDispatchError(res,error){
  if (error?.code?.startsWith("ERR_SQLITE") || /UNIQUE constraint failed/.test(error?.message || "")) {
    return sendJson(res, 409, { error: "資料已存在，請更換名稱" });
  }
  if (error instanceof HttpError) return sendJson(res, error.status, { error: error.message });
  if (["請先選擇職業", "身體或頭腦能量不足"].includes(error.message) ||
      error.message?.startsWith("還需要等待") ||
      error.message?.includes("不足") || error.message?.includes("限制") ||
      error.message?.includes("精通")) {
    return sendJson(res, 400, { error: error.message });
  }
  console.error(error);
  return sendJson(res, 500, { error: "伺服器發生錯誤" });
}
