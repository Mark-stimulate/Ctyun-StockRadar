import {fail,json,readJson} from './http.mjs';

const encoder = new TextEncoder();
const cookieName = '__Host-stock_session';
const lifetime = 12 * 60 * 60;
const usernamePattern = /^[a-z0-9][a-z0-9_.-]{2,31}$/;
const adminName = env => (env.ADMIN_USERNAME || 'admin').toLowerCase();
const cleanUsername = value => typeof value === 'string' ? value.trim().toLowerCase() : '';
const validPassword = password => typeof password === 'string' && password.length >= 8 && password.length <= 128;
const random = length => crypto.getRandomValues(new Uint8Array(length));
const hex = bytes => Array.from(new Uint8Array(bytes),byte=>byte.toString(16).padStart(2,'0')).join('');
const fromHex = value => Uint8Array.from(value.match(/.{2}/g),pair=>Number.parseInt(pair,16));
const digest = async value => hex(await crypto.subtle.digest('SHA-256',encoder.encode(value)));

async function sameDigest(first, second) {
  if (typeof crypto.subtle.timingSafeEqual === 'function') {
    return crypto.subtle.timingSafeEqual(fromHex(first),fromHex(second));
  }
  let difference = 0;
  for (let index = 0; index < first.length; index++) difference |= first.charCodeAt(index) ^ second.charCodeAt(index);
  return difference === 0 && first.length === second.length;
}

async function hashPassword(password,salt) {
  const key = await crypto.subtle.importKey('raw',encoder.encode(password),'PBKDF2',false,['deriveBits']);
  const hash = await crypto.subtle.deriveBits({name:'PBKDF2',salt:fromHex(salt),iterations:100000,hash:'SHA-256'},key,256);
  return hex(hash);
}

function cookie(value,duration) {
  return `${cookieName}=${value}; Path=/; Max-Age=${duration}; Secure; HttpOnly; SameSite=Strict`;
}

function sessionToken(request) {
  const match = /(?:^|;\s*)__Host-stock_session=([a-f0-9]{64})(?=;|$)/.exec(request.headers.get('Cookie') || '');
  return match?.[1];
}

export async function actorFor(request,env) {
  const token = sessionToken(request);
  if (!token) return null;
  const tokenHash = await digest(token);
  const row = await env.DB.prepare(`SELECT s.username,s.role,s.adminVersion,u.enabled
    FROM team_sessions s LEFT JOIN team_users u ON u.username=s.username
    WHERE s.tokenHash=? AND s.expiresAt > ?`).bind(tokenHash,Date.now()).first();
  if (!row) return null;
  if (row.role === 'admin') {
    if (row.username !== adminName(env) || !validPassword(env.ADMIN_PASSWORD)
      || !(await sameDigest(await digest(token+'\0'+env.ADMIN_PASSWORD),row.adminVersion))) return null;
  } else if (!row.enabled || row.username === adminName(env)) {
    return null;
  }
  return {username:row.username,role:row.role,tokenHash};
}

async function throttle(env,request) {
  const ip = request.headers.get('CF-Connecting-IP') || 'local';
  const client = await digest(ip);
  const now = Date.now();
  const row = await env.DB.prepare(`INSERT INTO login_attempts(client,tries,expiresAt) VALUES (?,1,?)
    ON CONFLICT(client) DO UPDATE SET
    tries=CASE WHEN expiresAt<=? THEN 1 ELSE tries+1 END,
    expiresAt=CASE WHEN expiresAt<=? THEN excluded.expiresAt ELSE expiresAt END
    RETURNING tries,expiresAt`).bind(client,now+300000,now,now).first();
  return {client,allowed:row.tries<=8,retry:Math.max(1,Math.ceil((row.expiresAt-now)/1000))};
}

async function login(request,env) {
  const input = await readJson(request);
  const username = cleanUsername(input?.username);
  if (!usernamePattern.test(username) || !validPassword(input?.password)) return fail(401,'账号或密码不正确。');
  const rate = await throttle(env,request);
  if (!rate.allowed) return json({error:'尝试次数过多，请稍后重试。'},429,{'Retry-After':String(rate.retry)});
  const user = await env.DB.prepare('SELECT passwordSalt,passwordHash,enabled FROM team_users WHERE username=?').bind(username).first();
  const derived = await hashPassword(input.password,user?.passwordSalt || '4897ad62ee8617e90e63d47c44f6dcb3');
  const administrator = username === adminName(env) && validPassword(env.ADMIN_PASSWORD)
    && await sameDigest(await digest(input.password),await digest(env.ADMIN_PASSWORD));
  const viewer = username !== adminName(env) && user?.enabled && await sameDigest(derived,user.passwordHash);
  if (!administrator && !viewer) return fail(401,'账号或密码不正确。');
  const role = administrator ? 'admin' : 'viewer';
  const token = hex(random(32));
  const expiresAt = Date.now() + lifetime * 1000;
  const version = administrator ? await digest(token+'\0'+env.ADMIN_PASSWORD) : null;
  const tokenHash = await digest(token);
  const [created] = await env.DB.batch([
    env.DB.prepare(`INSERT INTO team_sessions(tokenHash,username,role,adminVersion,expiresAt) SELECT ?,?,?,?,?
      WHERE ? OR EXISTS(SELECT 1 FROM team_users WHERE username=? AND enabled=1 AND passwordHash=?)`)
      .bind(tokenHash,username,role,version,expiresAt,Number(administrator),username,user?.passwordHash ?? ''),
    env.DB.prepare('DELETE FROM login_attempts WHERE client=? AND EXISTS(SELECT 1 FROM team_sessions WHERE tokenHash=?)')
      .bind(rate.client,tokenHash),
  ]);
  if (!created.meta.changes) return fail(401,'账号或密码不正确。');
  return json({user:{username,role}},200,{'Set-Cookie':cookie(token,lifetime)});
}

export async function handleSession(request,env,actor) {
  if (request.method === 'POST') return login(request,env);
  if (request.method === 'GET') return json({user:actor ? {username:actor.username,role:actor.role} : null});
  if (request.method === 'DELETE') {
    if (actor) await env.DB.prepare('DELETE FROM team_sessions WHERE tokenHash=?').bind(actor.tokenHash).run();
    return json({user:null},200,{'Set-Cookie':cookie('',0)});
  }
  return fail(405,'不支持此操作。');
}

export async function handleAccounts(request,env,actor) {
  if (actor.role !== 'admin') return fail(403,'只有管理员可以管理团队账号。');
  const db = env.DB;
  if (request.method === 'GET') {
    const result = await db.prepare('SELECT username,enabled,createdAt FROM team_users ORDER BY username').all();
    return json({accounts:result.results});
  }
  const input = await readJson(request);
  const username = cleanUsername(input?.username);
  if (!usernamePattern.test(username) || username === adminName(env)) return fail(400,'账号需为 3–32 位字母、数字、下划线、点号或连字符。');
  if (request.method === 'DELETE') {
    const [deleted] = await db.batch([
      db.prepare('DELETE FROM team_users WHERE username=?').bind(username),
      db.prepare("DELETE FROM team_sessions WHERE username=? AND role='viewer'").bind(username),
    ]);
    return deleted.meta.changes ? json({deleted:true}) : fail(404,'未找到该账号。');
  }
  if (request.method === 'PATCH' && typeof input?.enabled === 'boolean') {
    const result = await db.batch([
      db.prepare('UPDATE team_users SET enabled=? WHERE username=?').bind(Number(input.enabled),username),
      db.prepare("DELETE FROM team_sessions WHERE username=? AND role='viewer'").bind(username),
    ]);
    return result[0].meta.changes ? json({saved:true}) : fail(404,'未找到该账号。');
  }
  if (!['POST','PATCH'].includes(request.method)) return fail(405,'不支持此操作。');
  if (!validPassword(input?.password)) return fail(400,'密码长度需为 8–128 个字符。');
  const salt = hex(random(16));
  const hash = await hashPassword(input.password,salt);
  if (request.method === 'POST') {
    const result = await db.prepare(`INSERT INTO team_users(username,passwordSalt,passwordHash,createdAt)
      VALUES (?,?,?,?) ON CONFLICT(username) DO NOTHING`).bind(username,salt,hash,Date.now()).run();
    return result.meta.changes ? json({saved:true},201) : fail(409,'该账号已存在。');
  }
  const result = await db.batch([
    db.prepare('UPDATE team_users SET passwordSalt=?,passwordHash=? WHERE username=?').bind(salt,hash,username),
    db.prepare("DELETE FROM team_sessions WHERE username=? AND role='viewer'").bind(username),
  ]);
  return result[0].meta.changes ? json({saved:true}) : fail(404,'未找到该账号。');
}

export async function changePassword(request,env,actor) {
  if (actor.role !== 'viewer') return fail(403,'管理员密码由 Cloudflare Secret 管理。');
  const input = await readJson(request);
  if (!validPassword(input?.currentPassword) || !validPassword(input?.password)) return fail(400,'密码长度需为 8–128 个字符。');
  const db = env.DB;
  const user = await db.prepare('SELECT passwordSalt,passwordHash FROM team_users WHERE username=? AND enabled=1').bind(actor.username).first();
  if (!user || !(await sameDigest(await hashPassword(input.currentPassword,user.passwordSalt),user.passwordHash))) return fail(403,'当前密码不正确。');
  const salt = hex(random(16));
  const hash = await hashPassword(input.password,salt);
  const result = await db.batch([
    db.prepare('UPDATE team_users SET passwordSalt=?,passwordHash=? WHERE username=? AND passwordHash=? AND enabled=1')
      .bind(salt,hash,actor.username,user.passwordHash),
    db.prepare(`DELETE FROM team_sessions WHERE username=? AND role='viewer' AND tokenHash<>?
      AND EXISTS (SELECT 1 FROM team_users WHERE username=? AND passwordHash=?)`)
      .bind(actor.username,actor.tokenHash,actor.username,hash),
  ]);
  return result[0].meta.changes ? json({saved:true}) : fail(409,'密码已变更，请重新登录。');
}

export function cleanExpiredSessions(env) {
  const now = Date.now();
  return env.DB.batch([
    env.DB.prepare('DELETE FROM team_sessions WHERE expiresAt<=?').bind(now),
    env.DB.prepare('DELETE FROM login_attempts WHERE expiresAt<=?').bind(now),
  ]);
}
