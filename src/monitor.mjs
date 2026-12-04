import {listFlavors,listRegions,listZones,lookup} from './ctyun.mjs';
import {documentedGpuLabel} from './flavor.mjs';
import {fail,json,readJson} from './http.mjs';
import {wecomWebhook} from './wecom.mjs';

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
const intervalKey = 'checkIntervalMinutes';
const validInterval = minutes => Number.isInteger(minutes) && minutes>=5 && minutes<=1440 && minutes%5===0;
async function interval(env) {
  const row = await env.DB.prepare('SELECT value FROM metadata WHERE key=?').bind(intervalKey).first();
  const value = Number(row?.value || env.MONITOR_INTERVAL_MINUTES);
  return validInterval(value) ? value : 5;
}
async function saveInterval(request,env) {
  const input = await readJson(request);
  if (!validInterval(input?.minutes)) return fail(400,'检查间隔需为 5–1440 分钟，且为 5 的倍数。');
  await env.DB.prepare('INSERT INTO metadata(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
    .bind(intervalKey,String(input.minutes)).run();
  return json({minutes:input.minutes});
}
const present = row => ({
  id:row.id, flavor:row.flavor, region:row.region, regionId:row.regionId, zone:row.zone,
  cpu:row.cpu, ram:row.ram, enabled:Boolean(row.enabled), status:row.status,
  checkedAt:row.checkedAt, detail:row.detail, requester:row.requester, notifyRestock:Boolean(row.notifyRestock),
  gpuLabel:row.gpuLabel ?? documentedGpuLabel(row.flavor),
});

const demoFlavors = [
  ['c7.large.2','华东1','华东1','可用区 1',2,4,'available'],
  ['s7.xlarge.2','华北2','华北2','可用区 2',4,8,'soldout'],
  ['g7.2xlarge.4','华东1','华东1','可用区 2',8,32,'available'],
  ['m7.2xlarge.8','华南2','华南2','可用区 1',8,64,'soldout'],
  ['c7.4xlarge.2','西南1','西南1','可用区 1',16,32,'available'],
  ['s7.large.2','华东2','华东2','可用区 1',2,4,'unknown'],
];

function demoCatalog(kind,regionId,zone) {
  const selected = demoFlavors.filter(row=>row[2] === regionId);
  const unique = items => [...new Map(items.map(item=>[item.id,item])).values()];
  if (kind === 'regions') return unique(demoFlavors.map(([,name,id])=>({id,name,parent:''})));
  if (kind === 'zones') return unique(selected.map(([, , , id])=>({id,name:id})));
  return selected.filter(row=>!zone || row[3] === zone).map(([name,,,,cpu,ram,status])=>({
    id:name,name,cpu,ram,gpuLabel:documentedGpuLabel(name),available:status === 'available' ? true : status === 'soldout' ? false : null,
  }));
}

async function catalog(env,scope,mode,kind,params) {
  const regionId = params.get('regionId') || '';
  const zone = params.get('zone') || '';
  const idPattern = /^[a-zA-Z0-9_-]{1,100}$/;
  if (mode === 'demo') return json({items:demoCatalog(kind,regionId,zone)});
  if ((kind !== 'regions' && !idPattern.test(regionId)) || (zone && !idPattern.test(zone))) {
    return fail(400,'请先选择资源池和可用区。');
  }
  const secrets = await credentials(env,scope);
  if (!secrets) return fail(409,'请先在监控设置中连接天翼云 API，再加载可选项。');
  try {
    if (kind === 'regions') return json({items:await listRegions(secrets)});
    if (kind === 'zones') return json({items:await listZones(regionId,secrets)});
    return json({items:await listFlavors(regionId,zone,secrets)});
  } catch (error) { return fail(502,error.message); }
}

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
  const [monitors,events,last,saved,minutes] = await Promise.all([
    rows(db.prepare('SELECT * FROM monitors WHERE scope=? AND mode=? ORDER BY createdAt DESC, id').bind(scope,mode)),
    rows(db.prepare('SELECT flavor,region,zone,status,at,gpuLabel FROM events WHERE scope=? AND mode=? ORDER BY at DESC LIMIT 100').bind(scope,mode)),
    db.prepare('SELECT value FROM metadata WHERE key=?').bind('lastBackgroundRun:'+scope).first(),
    db.prepare('SELECT key FROM metadata WHERE key=?').bind(credentialKey(scope)).first(),
    interval(env),
  ]);
  const activity = events.map(event=>({...event,gpuLabel:event.gpuLabel ?? documentedGpuLabel(event.flavor)}));
  return json({monitors:monitors.map(present),events:activity,connected:Boolean(saved || envCredentials(env)),savedCredentials:role === 'admin' && Boolean(saved),canConfigure:role === 'admin' && Boolean(env.MONITOR_SECRET_KEY),
    wecomConfigured:role === 'admin' && Boolean(wecomWebhook(env)),
    interval:minutes,lastRun:last ? Number(last.value) : null});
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
  const cancelAlerts = () => db.prepare('DELETE FROM wecom_outbox WHERE monitorId=? AND completedAt IS NULL').bind(id);
  if (request.method === 'DELETE' && existing) {
    await db.batch([db.prepare('DELETE FROM monitors WHERE id=?').bind(id),cancelAlerts()]);
    return json({deleted:true});
  }
  const input = await readJson(request);
  if (!input) return fail(400,'监控设置的格式无效。');
  if (existing && typeof input.enabled === 'boolean') {
    const update = db.prepare('UPDATE monitors SET enabled=?,lease=NULL,leaseUntil=0 WHERE id=?').bind(Number(input.enabled),id);
    await db.batch(input.enabled ? [update] : [update,cancelAlerts()]);
    return json({id});
  }
  const item = normalize(input,mode);
  if (!item) return fail(400,'请核对规格编码、资源池、可用区和硬件参数。');
  const requester = typeof input.requester === 'string' ? input.requester.replace(/\s+/g,' ').trim() : null;
  if (input.requester !== undefined && (requester === null || requester.length > 40)) return fail(400,'需求人须为不超过 40 字符的姓名。');
  const notifyRestock = mode !== 'live' ? 0 : typeof input.notifyRestock === 'boolean' ? Number(input.notifyRestock) : null;
  if (notifyRestock === 1 && !wecomWebhook(env)) return fail(409,'请先在 Cloudflare 配置企业微信 Webhook。');
  const fields = [item.flavor,item.region,item.regionId,item.zone,item.cpu,item.ram];
  try {
    if (existing) {
      const changed = item.flavor.toLowerCase() !== existing.flavor.toLowerCase() || item.regionId !== existing.regionId || item.zone.toLowerCase() !== existing.zone.toLowerCase();
      const reset = changed ? ",status='unknown',confirmed=NULL,checkedAt=NULL,scheduleAnchor=NULL,detail='',gpuLabel=NULL,lease=NULL,leaseUntil=0" : '';
      const update = db.prepare(`UPDATE monitors SET flavor=?,region=?,regionId=?,zone=?,cpu=?,ram=?,requester=COALESCE(?,requester),notifyRestock=COALESCE(?,notifyRestock)${reset} WHERE id=?`)
        .bind(...fields,requester,notifyRestock,id);
      await db.batch(changed || notifyRestock === 0 ? [update,cancelAlerts()] : [update]);
      return json({id});
    }
    const monitorId = crypto.randomUUID();
    const saved = await db.prepare(`INSERT INTO monitors (id,scope,mode,flavor,region,regionId,zone,cpu,ram,createdAt,notifyRestock,requester)
      SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE (SELECT COUNT(*) FROM monitors WHERE scope=? AND mode=?) < 40`)
      .bind(monitorId,scope,mode,...fields,Date.now(),notifyRestock ?? 0,requester ?? '',scope,mode).run();
    return saved.meta.changes ? json({id:monitorId},201) : fail(409,'每种模式最多保存 40 个监控项。');
  } catch (error) {
    if (String(error).includes('UNIQUE constraint failed')) return fail(409,'该资源池和可用区已配置此规格。');
    throw error;
  }
}

function demoCheck(monitor) {
  return {status:monitor.status === 'unknown' ? 'available' : monitor.status,detail:'演示库存结果。'};
}

export async function runChecks(env,{mode='live',scheduledTime=null}={}) {
  const due = Number.isFinite(scheduledTime);
  const db = env.DB;
  const scope = teamScope;
  const secrets = mode === 'live' ? await credentials(env,scope) : null;
  if (mode === 'live' && !secrets) return {checked:0,failed:0,needsCredentials:true};
  const now = Date.now();
  const clock = due ? 'COALESCE(scheduleAnchor,checkedAt)' : 'checkedAt';
  const cutoff = due ? scheduledTime - await interval(env)*60000 : now - (mode === 'live' ? 10000 : 0);
  const lease = crypto.randomUUID();
  const monitors = await rows(db.prepare(`UPDATE monitors SET lease=?,leaseUntil=? WHERE id IN (
    SELECT id FROM monitors WHERE scope=? AND mode=? AND enabled=1 AND leaseUntil<=?
    AND (${clock} IS NULL OR ${clock}<=?) ORDER BY checkedAt,createdAt LIMIT 40
  ) RETURNING *`).bind(lease,now+120000,scope,mode,now,cutoff));

  const results = [];
  for (let index=0; index<monitors.length; index+=5) {
    const next = await Promise.all(monitors.slice(index,index+5).map(async monitor=>{
      const outcome = mode === 'demo' ? demoCheck(monitor) : await lookup(monitor,secrets);
      const confirmed = ['available','soldout'].includes(outcome.status) ? outcome.status : null;
      return {id:monitor.id,event:crypto.randomUUID(),confirmed,at:Date.now(),...outcome};
    }));
    results.push(...next);
  }
  const statements = [];
  if (results.length) {
    const payload = JSON.stringify(results);
    const from = `WITH results AS (SELECT value->>'id' AS id,value->>'event' AS event,value->>'confirmed' AS confirmed,
      value->>'status' AS status,value->>'at' AS at,value->>'detail' AS detail,value->>'gpuLabel' AS gpuLabel FROM json_each(?))`;
    statements.push(db.prepare(`${from} INSERT INTO events (id,scope,mode,flavor,region,zone,status,at,gpuLabel)
      SELECT r.event,m.scope,m.mode,m.flavor,m.region,m.zone,r.status,r.at,COALESCE(r.gpuLabel,m.gpuLabel) FROM monitors m JOIN results r ON m.id=r.id
      WHERE m.lease=? AND r.confirmed IS NOT NULL AND (m.confirmed IS NULL OR m.confirmed<>r.confirmed)`).bind(payload,lease));
    if (mode === 'live') {
      statements.push(db.prepare(`${from} DELETE FROM wecom_outbox WHERE completedAt IS NULL AND monitorId IN (
        SELECT m.id FROM monitors m JOIN results r ON m.id=r.id WHERE m.lease=? AND r.confirmed='soldout'
      )`).bind(payload,lease));
      if (wecomWebhook(env)) {
        statements.push(db.prepare(`${from} INSERT INTO wecom_outbox (id,monitorId,nextAttemptAt)
          SELECT r.event,m.id,r.at FROM monitors m JOIN results r ON m.id=r.id
          WHERE m.lease=? AND m.notifyRestock=1 AND m.confirmed='soldout' AND r.confirmed='available'`).bind(payload,lease));
      }
    }
    statements.push(db.prepare(`${from} UPDATE monitors SET status=r.status,confirmed=COALESCE(r.confirmed,monitors.confirmed),gpuLabel=COALESCE(r.gpuLabel,monitors.gpuLabel),
      detail=r.detail,checkedAt=r.at,scheduleAnchor=COALESCE(?,r.at),lease=NULL,leaseUntil=0
      FROM results r WHERE monitors.id=r.id AND monitors.lease=?`).bind(payload,scheduledTime,lease));
  }
  if (due) statements.push(db.prepare(`INSERT INTO metadata(key,value) VALUES (?,?)
    ON CONFLICT(key) DO UPDATE SET value=excluded.value`).bind('lastBackgroundRun:'+scope,String(Date.now())));
  if (statements.length) await db.batch(statements);
  return {checked:results.length,failed:results.filter(row=>row.status==='error').length};
}

export async function handleMonitorApi(request,env,actor) {
  const url = new URL(request.url);
  const path = url.pathname;
  const scope = teamScope;
  const mode = actor.role === 'admin' && url.searchParams.get('mode') === 'demo' ? 'demo' : 'live';
  if (path === '/api/dashboard' && request.method === 'GET') return dashboard(env,scope,mode,actor.role);
  if (actor.role !== 'admin') return fail(403,'只有管理员可以修改监控配置。');
  const directory = /^\/api\/catalog\/(regions|zones|flavors)$/.exec(path);
  if (directory && request.method === 'GET') return catalog(env,scope,mode,directory[1],url.searchParams);
  if (path === '/api/settings' && request.method === 'PUT') return saveInterval(request,env);
  if (path === '/api/credentials' && ['PUT','DELETE'].includes(request.method)) return configureCredentials(request,env,scope);
  if (path === '/api/check' && request.method === 'POST') {
    if (!(await readJson(request))) return fail(400,'请求格式无效。');
    const result = await runChecks(env,{mode});
    return result.needsCredentials ? fail(409,'请先配置天翼云 API 凭据。') : json(result);
  }
  if (path === '/api/monitors' && request.method === 'POST') return mutate(request,env,scope,mode,null);
  const match = /^\/api\/monitors\/([a-f0-9-]+)$/.exec(path);
  if (match && ['PATCH','DELETE'].includes(request.method)) return mutate(request,env,scope,mode,match[1]);
  return fail(404,'未找到该操作。');
}
