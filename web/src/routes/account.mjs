import { randomBytes, timingSafeEqual } from "node:crypto";

const safeUsername = str => typeof str === "string" && /^[\p{L}\p{N}_]{2,24}$/u.test(str) && !str.startsWith("__");
const safePassword = str => typeof str === "string" && str.length >= 8 && str.length <= 128;

// Called by the existing dispatcher after POST Origin and JSON body checks.
export function createAccountRoutes({db,MODE,passwordHash,newSession,clearSession,snapshot,sendJson,HttpError}) {
  function handleRegister(res,data) {
      if (MODE !== "multi") throw new HttpError(404, "單機模式無需註冊");
      if (!safeUsername(data.username) || !safePassword(data.password)) {
        throw new HttpError(400, "帳號須為 2 至 24 個字元；密碼須為 8 至 128 個字元");
      }
      if (db.prepare("SELECT id FROM users WHERE username=?").get(data.username)) {
        throw new HttpError(409, "帳號已被使用");
      }
      const salt = randomBytes(16).toString("hex");
      const created = db.prepare("INSERT INTO users(username,password_salt,password_hash,created_at) VALUES(?,?,?,?)")
        .run(data.username, salt, passwordHash(data.password, salt), Date.now());
      const user = db.prepare("SELECT * FROM users WHERE id=?").get(Number(created.lastInsertRowid));
      newSession(res, user.id);
      return sendJson(res, 200, snapshot(user));
  }

  function handleLogin(res,data) {
      if (MODE !== "multi") throw new HttpError(404, "單機模式無需登入");
      const user = typeof data.username === "string"
        ? db.prepare("SELECT * FROM users WHERE username=?").get(data.username) : null;
      if (!user || !safePassword(data.password)) throw new HttpError(401, "帳號或密碼錯誤");
      const actual = Buffer.from(passwordHash(data.password, user.password_salt), "hex");
      const expected = Buffer.from(user.password_hash, "hex");
      if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
        throw new HttpError(401, "帳號或密碼錯誤");
      }
      newSession(res, user.id);
      return sendJson(res, 200, snapshot(user));
  }

  function handleLogout(req,res) {
      if (MODE === "multi") clearSession(req, res);
      return sendJson(res, 200, { ok: true });
  }
  return {handleRegister,handleLogin,handleLogout};
}
