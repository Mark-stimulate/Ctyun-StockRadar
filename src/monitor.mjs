import {lookup} from './ctyun.mjs';
import {fail,json,readJson} from './http.mjs';

export const teamScope = 'team';
const rows = async query => (await query.all()).results;
const envCredentials = env => env.CTYUN_AK && env.CTYUN_SK ? {CTYUN_AK:env.CTYUN_AK,CTYUN_SK:env.CTYUN_SK} : null;
const secretKey = (env, usage) => crypto.subtle.importKey(
  'raw',Uint8Array.from(atob(env.MONITOR_SECRET_KEY),character=>character.charCodeAt(0)),{name:'AES-GCM'},false,[usage],
);
const credentialKey = scope => 'ctyun-credentials:'+scope;
const toBase64 = buffer => btoa(String.fromCharCode(...new Uint8Array(buffer)));

async function credentials(env,scope) {
  if (env.MONITOR_SECRET_KEY && scope) {
    const row = await env.DB.prepare('SELECT value FROM metadata WHERE key=?').bind(credentialKey(scope)).first();
    if (row) {
      const [iv,ciphertext] = row.value.split(':').map(value=>Uint8Array.from(atob(value),character=>character.charCodeAt(0)));
      const plain = await crypto.subtle.decrypt(
        {name:'AES-GCM',iv,additionalData:new TextEncoder().encode(scope)},await secretKey(env,'decrypt'),ciphertext,
      );
      return JSON.parse(new TextDecoder().decode(plain));
    }
  }
  return envCredentials(env);
}

async function configureCredentials(request,env,scope) {
  if (!env.MONITOR_SECRET_KEY) return fail(409,'请通过服务端环境变量配置凭据。');
  const key = credentialKey(scope);
  if (request.method === 'DELETE') {
    await env.DB.prepare('DELETE FROM metadata WHERE key=?').bind(key).run();
    return json({saved:false});
  }
  const input = await readJson(request);
  if (typeof input?.accessKey !== 'string' || typeof input?.secretKey !== 'string') return fail(400,'请输入有效的访问密钥。');
  const accessKey = input.accessKey.trim();
  const secret = input.secretKey.trim();
  if (!/^[a-zA-Z0-9_-]{8,128}$/.test(accessKey) || !/^[!-~]{8,128}$/.test(secret)) return fail(400,'请输入有效的访问密钥。');
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plain = new TextEncoder().encode(JSON.stringify({CTYUN_AK:accessKey,CTYUN_SK:secret}));
  const ciphertext = await crypto.subtle.encrypt(
    {name:'AES-GCM',iv,additionalData:new TextEncoder().encode(scope)},await secretKey(env,'encrypt'),plain,
  );
  await env.DB.prepare('INSERT INTO metadata (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
    .bind(key,toBase64(iv)+':'+toBase64(ciphertext)).run();
  return json({saved:true});
}
const interval = env => Math.max(1, Math.min(1440, Math.floor(Number(env.MONITOR_INTERVAL_MINUTES) || 5)));
const present = row => ({
  id:row.id, flavor:row.flavor, region:row.region, regionId:row.regionId, zone:row.zone,
  cpu:row.cpu, ram:row.ram, enabled:Boolean(row.enabled), status:row.status,
  checkedAt:row.checkedAt, detail:row.detail,
});

const demoFlavors = [
  ['c7.large.2','华东1','华东1','可用区 1',2,4,'available'],
  ['s7.xlarge.2','华北2','华北2','可用区 2',4,8,'soldout'],
  ['g7.2xlarge.4','华东1','华东1','可用区 2',8,32,'available'],
  ['m7.2xlarge.8','华南2','华南2','可用区 1',8,64,'soldout'],
  ['c7.4xlarge.2','西南1','西南1','可用区 1',16,32,'available'],
  ['s7.large.2','华东2','华东2','可用区 1',2,4,'unknown'],
];

function seedDemo(db,scope) {
  const now = Date.now();
  const key = `demo:${scope}`;
  const start = 'INSERT OR IGNORE INTO';
  const where = 'WHERE NOT EXISTS (SELECT 1 FROM metadata WHERE key = ?)';
  const monitors = demoFlavors.map((item,index)=>{
    const [flavor,region,regionId,zone,cpu,ram,status] = item;
    return db.prepare(`${start} monitors (id,scope,mode,flavor,region,regionId,zone,cpu,ram,status,confirmed,checkedAt,createdAt)
      SELECT ?,?,'demo',?,?,?,?,?,?,?,?,?,? ${where}`).bind(
      crypto.randomUUID(),scope,flavor,region,regionId,zone,cpu,ram,status,status === 'unknown' ? null : status,
      status === 'unknown' ? null : now-180000-index*17000,now-index,key,
    );
  });
  const events = [2,1,0,3,4].map((source,index)=>{
    const [flavor,region,,zone,,,status] = demoFlavors[source];
    return db.prepare(`${start} events (id,scope,mode,flavor,region,zone,status,at)
      SELECT ?,?,'demo',?,?,?,?,? ${where}`).bind(crypto.randomUUID(),scope,flavor,region,zone,status,now-900000-index*6900000,key);
  });
  return db.batch([...monitors,...events,db.prepare('INSERT OR IGNORE INTO metadata (key,value) VALUES (?,?)').bind(key,'1')]);
}

async function dashboard(env,scope,mode,role) {
  const db = env.DB;
  const seedKey = `demo:${scope}`;
  if (mode === 'demo' && !(await db.prepare('SELECT value FROM metadata WHERE key=?').bind(seedKey).first())) {
    await seedDemo(db,scope);
  }
  const [monitors,events,last,saved] = await Promise.all([
    rows(db.prepare('SELECT * FROM monitors WHERE scope=? AND mode=? ORDER BY createdAt DESC, id').bind(scope,mode)),
    rows(db.prepare('SELECT flavor,region,zone,status,at FROM events WHERE scope=? AND mode=? ORDER BY at DESC LIMIT 100').bind(scope,mode)),
    db.prepare('SELECT value FROM metadata WHERE key IN (?,?) ORDER BY CAST(value AS INTEGER) DESC LIMIT 1').bind('lastBackgroundRun:'+scope,'lastBackgroundRun').first(),
    db.prepare('SELECT key FROM metadata WHERE key=?').bind(credentialKey(scope)).first(),
  ]);
  return json({monitors:monitors.map(present),events,connected:Boolean(saved || envCredentials(env)),savedCredentials:role === 'admin' && Boolean(saved),canConfigure:role === 'admin' && Boolean(env.MONITOR_SECRET_KEY),
    interval:interval(env),poller:true,lastRun:last ? Number(last.value) : null});
}

function normalize(input,mode) {
  const text = key => typeof input[key] === 'string' ? input[key].trim() : '';
  const flavor = text('flavor');
  const region = text('region');
  const zone = text('zone');
  const regionId = text('regionId') || (mode === 'demo' ? region : '');
  const cpu = input.cpu === '' || input.cpu == null ? null : Number(input.cpu);
  const ram = input.ram === '' || input.ram == null ? null : Number(input.ram);
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,99}$/.test(flavor) || !region || region.length > 100 || zone.length > 100 || regionId.length > 100) return null;
  if (mode === 'live' && (!/^[a-zA-Z0-9_-]+$/.test(regionId) || (zone && !/^[a-zA-Z0-9_-]+$/.test(zone)))) return null;
  if ([cpu,ram].some(n=>n!==null && (!Number.isInteger(n) || n<1 || n>16384))) return null;
  return {flavor,region,regionId,zone,cpu,ram};
}

async function mutate(request,env,scope,mode,id) {
  const db = env.DB;
  const existing = id ? await db.prepare('SELECT * FROM monitors WHERE id=? AND scope=? AND mode=?').bind(id,scope,mode).first() : null;
  if (id && !existing) return fail(404,'未找到该监控项。');
  if (request.method === 'DELETE' && existing) {
    await db.prepare('DELETE FROM monitors WHERE id=?').bind(id).run();
    return json({deleted:true});
  }
  const input = await readJson(request);
  if (!input) return fail(400,'监控设置的格式无效。');
  if (existing && typeof input.enabled === 'boolean') {
    await db.prepare('UPDATE monitors SET enabled=?,lease=NULL,leaseUntil=0 WHERE id=?').bind(Number(input.enabled),id).run();
    return json({id});
  }
  const item = normalize(input,mode);
  if (!item) return fail(400,'请核对规格编码、资源池、可用区和硬件参数。');
  const fields = [item.flavor,item.region,item.regionId,item.zone,item.cpu,item.ram];
  try {
    if (existing) {
      const changed = item.flavor.toLowerCase() !== existing.flavor.toLowerCase() || item.regionId !== existing.regionId || item.zone.toLowerCase() !== existing.zone.toLowerCase();
      const reset = changed ? ",status='unknown',confirmed=NULL,checkedAt=NULL,detail='',lease=NULL,leaseUntil=0" : '';
      await db.prepare(`UPDATE monitors SET flavor=?,region=?,regionId=?,zone=?,cpu=?,ram=?${reset} WHERE id=?`).bind(...fields,id).run();
      return json({id});
    }
    const monitorId = crypto.randomUUID();
    const saved = await db.prepare(`INSERT INTO monitors (id,scope,mode,flavor,region,regionId,zone,cpu,ram,createdAt)
      SELECT ?,?,?,?,?,?,?,?,?,? WHERE (SELECT COUNT(*) FROM monitors WHERE scope=? AND mode=?) < 50`)
      .bind(monitorId,scope,mode,...fields,Date.now(),scope,mode).run();
    return saved.meta.changes ? json({id:monitorId},201) : fail(409,'每种模式最多保存 50 个监控项。');
  } catch (error) {
    if (String(error).includes('UNIQUE constraint failed')) return fail(409,'该资源池和可用区已配置此规格。');
    throw error;
  }
}

async function checkOne(env,monitor,cutoff,secrets) {
  const db = env.DB;
  const now = Date.now();
  const lease = crypto.randomUUID();
  const claim = await db.prepare(`UPDATE monitors SET lease=?,leaseUntil=? WHERE id=? AND enabled=1 AND leaseUntil<=?
    AND (checkedAt IS NULL OR checkedAt<=?) RETURNING *`).bind(lease,now+60000,monitor.id,now,cutoff).first();
  if (!claim) return null;
  const result = claim.mode === 'demo'
    ? {status:claim.status === 'unknown' ? 'available' : claim.status,detail:'演示库存结果。'}
    : await lookup(claim,secrets);
  const confirmed = ['available','soldout'].includes(result.status);
  const at = Date.now();
  const statements = [];
  if (confirmed) {
    statements.push(db.prepare(`INSERT INTO events (id,scope,mode,flavor,region,zone,status,at)
      SELECT ?,scope,mode,flavor,region,zone,?,? FROM monitors WHERE id=? AND lease=? AND (confirmed IS NULL OR confirmed<>?)`)
      .bind(crypto.randomUUID(),result.status,at,claim.id,lease,result.status));
  }
  statements.push(db.prepare(`UPDATE monitors SET status=?,confirmed=COALESCE(?,confirmed),detail=?,checkedAt=?,lease=NULL,leaseUntil=0
    WHERE id=? AND lease=?`).bind(result.status,confirmed ? result.status : null,result.detail,at,claim.id,lease));
  const results = await db.batch(statements);
  return results.at(-1).meta.changes ? result.status : null;
}

export async function runChecks(env, {scope = null, mode = 'live', due = false} = {}) {
  const personal = mode === 'live' && scope ? await credentials(env,scope) : null;
  if (mode === 'live' && scope && !personal) return {checked:0,failed:0,needsCredentials:true};
  const db = env.DB;
  const cutoff = Date.now() - (due ? interval(env)*60000 : mode === 'live' ? 10000 : 0);
  const monitors = await rows(db.prepare(`SELECT monitors.id, monitors.scope FROM monitors
    WHERE mode=? AND (? IS NULL OR scope=?) AND enabled=1 AND leaseUntil<=?
    AND (checkedAt IS NULL OR checkedAt<=?)
    AND (? OR EXISTS (SELECT 1 FROM metadata WHERE key='ctyun-credentials:' || monitors.scope))
    ORDER BY checkedAt,createdAt LIMIT 10`)
    .bind(mode,scope,scope,Date.now(),cutoff,Number(mode==='demo' || Boolean(personal || envCredentials(env)))));
  const selected = new Map();
  for (const monitor of monitors) {
    if (!selected.has(monitor.scope)) selected.set(monitor.scope,mode === 'live' ? (personal || await credentials(env,monitor.scope)) : null);
  }
  const statuses = [];
  for (let index=0; index<monitors.length; index+=8) {
    statuses.push(...await Promise.all(monitors.slice(index,index+8).map(monitor=>{
      const secrets = selected.get(monitor.scope);
      return mode === 'live' && !secrets ? null : checkOne(env,monitor,cutoff,secrets);
    })));
  }
  if (due) {
    const keys = scope ? ['lastBackgroundRun:'+scope] : ['lastBackgroundRun',...Array.from(selected.keys(),scope=>'lastBackgroundRun:'+scope)];
    const now = String(Date.now());
    await db.batch(keys.map(key=>db.prepare(
      'INSERT INTO metadata (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value',
    ).bind(key,now)));
  }
  return {checked:statuses.filter(Boolean).length,failed:statuses.filter(status=>status==='error').length};
}

export async function handleMonitorApi(request,env,actor) {
  const url = new URL(request.url);
  const path = url.pathname;
  const scope = teamScope;
  const mode = actor.role === 'admin' && url.searchParams.get('mode') === 'demo' ? 'demo' : 'live';
  if (path === '/api/dashboard' && request.method === 'GET') return dashboard(env,scope,mode,actor.role);
  if (actor.role !== 'admin') return fail(403,'只有管理员可以修改监控配置。');
  if (path === '/api/credentials' && ['PUT','DELETE'].includes(request.method)) return configureCredentials(request,env,scope);
  if (path === '/api/check' && request.method === 'POST') {
    if (!(await readJson(request))) return fail(400,'请求格式无效。');
    const result = await runChecks(env,{scope,mode});
    return result.needsCredentials ? fail(409,'请先配置天翼云 API 凭据。') : json(result);
  }
  if (path === '/api/monitors' && request.method === 'POST') return mutate(request,env,scope,mode,null);
  const match = /^\/api\/monitors\/([a-f0-9-]+)$/.exec(path);
  if (match && ['PATCH','DELETE'].includes(request.method)) return mutate(request,env,scope,mode,match[1]);
  return fail(404,'未找到该操作。');
}
