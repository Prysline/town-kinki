import { randomBytes, createHash, scryptSync } from "node:crypto";

// Use the server-owned database and real session time, not the game clock.
export function createSessionIdentity({db,MODE,COOKIE,COOKIE_SECURE}){
const sessionHash = token => createHash("sha256").update(token).digest("hex");
const passwordHash = (password, salt) => scryptSync(password, salt, 64).toString("hex");

function getSoloUser() {
  let user = db.prepare("SELECT * FROM users WHERE username=?").get("__local_player__");
  if (!user) {
    const salt = randomBytes(16).toString("hex");
    db.prepare("INSERT INTO users(username,password_salt,password_hash,created_at) VALUES(?,?,?,?)")
      .run("__local_player__", salt, passwordHash(randomBytes(32).toString("hex"), salt), Date.now());
    user = db.prepare("SELECT * FROM users WHERE username=?").get("__local_player__");
  }
  return user;
}

function parseCookies(req) {
  return Object.fromEntries((req.headers.cookie || "").split(";").map(item => {
    const i = item.indexOf("=");
    return i < 0 ? ["", ""] : [item.slice(0, i).trim(), item.slice(i + 1).trim()];
  }));
}

function getUser(req) {
  if (MODE === "solo") return getSoloUser();
  const token = parseCookies(req)[COOKIE];
  if (!token || !/^[A-Za-z0-9_-]{20,100}$/.test(token)) return null;
  return db.prepare("SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>?")
    .get(sessionHash(token), Date.now()) ?? null;
}

function newSession(res, userId) {
  const token = randomBytes(32).toString("base64url");
  db.prepare("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)")
    .run(sessionHash(token), userId, Date.now() + 7 * 86400000);
  res.setHeader("Set-Cookie", COOKIE + "=" + token + "; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800" + (COOKIE_SECURE ? "; Secure" : ""));
}

function clearSession(req, res) {
  const token = parseCookies(req)[COOKIE];
  if (token) db.prepare("DELETE FROM sessions WHERE token_hash=?").run(sessionHash(token));
  res.setHeader("Set-Cookie", COOKIE + "=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0" + (COOKIE_SECURE ? "; Secure" : ""));
}

  return {passwordHash,getSoloUser,getUser,newSession,clearSession};
}
