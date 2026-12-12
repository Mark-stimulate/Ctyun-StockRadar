import {listFlavors,listRegions,listZones,lookup} from './ctyun.mjs';
import {documentedGpuLabel} from './flavor.mjs';
import {fail,json,readJson} from './http.mjs';
import {wecomWebhook,notificationAction,operations} from './wecom.mjs';
import {parsePeople,subscribers,summary,expired} from './subscriptions.mjs';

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
const validInterval = minutes => Number.isInteger(minutes) && (minutes===1 || minutes===3 || (minutes>=5 && minutes<=1440 && minutes%5===0));
async function interval(env) {
  const row = await env.DB.prepare('SELECT value FROM metadata WHERE key=?').bind(intervalKey).first();
  const value = Number(row?.value || env.MONITOR_INTERVAL_MINUTES);
  return validInterval(value) ? value : 5;
}
async function saveInterval(request,env) {
  const input = await readJson(request);
  if (!validInterval(input?.minutes)) return fail(400,'可选 1、3 分钟或 5–1440 分钟内的 5 的倍数。');
  await env.DB.prepare('INSERT INTO metadata(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
    .bind(intervalKey,String(input.minutes)).run();
  return json({minutes:input.minutes});
}
const present = (row,role,minutes,now) => ({
  id:row.id, flavor:row.flavor, region:row.region, regionId:row.regionId, zone:row.zone,
  cpu:row.cpu, ram:row.ram, status:row.status, ...summary(row,role,minutes,now),
  checkedAt:row.checkedAt, detail:row.detail, notifyRestock:Boolean(row.notifyRestock),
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
  const now = Date.now();
  return json({monitors:monitors.map(row=>present(row,role,minutes,now)),events:activity,connected:Boolean(saved || envCredentials(env)),savedCredentials:role === 'admin' && Boolean(saved),canConfigure:role === 'admin' && Boolean(env.MONITOR_SECRET_KEY),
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
  const now = Date.now();
  const conflict = () => fail(409,'监控已变更，请刷新列表后重试。');
  const cancel = () => db.prepare(`UPDATE wecom_outbox SET outcome='cancelled',completedAt=?
    WHERE monitorId=? AND completedAt IS NULL AND revision=? AND changes()>0`).bind(now,id,existing?.revision??0);
  if (request.method === 'DELETE' && existing) {
    const [deleted] = await db.batch([db.prepare('DELETE FROM monitors WHERE id=? AND revision=?').bind(id,existing.revision),cancel()]);
    return deleted.meta.changes ? json({deleted:true}) : conflict();
  }
  const input = await readJson(request);
  if (!input) return fail(400,'监控设置的格式无效。');
  if (existing && input.revision!==undefined && input.revision!==existing.revision) return conflict();
  if (existing && typeof input.enabled === 'boolean') {
    if (input.enabled && expired(existing)) return fail(409,'需求已全部到期，请先编辑需求人有效期。');
    const update = db.prepare(`UPDATE monitors SET enabled=?,archivedAt=NULL,lease=NULL,leaseUntil=0,revision=revision+1
      WHERE id=? AND revision=?`).bind(Number(input.enabled),id,existing.revision);
    const [saved] = await db.batch([update,cancel()]);
    return saved.meta.changes ? json({id}) : conflict();
  }
  const people = existing && input.subscribers===undefined && input.requester===undefined ? subscribers(existing) : parsePeople(input);
  if (!people) return fail(400,'请核对姓名、成员 ID 和有效期，最多 12 位需求人，姓名和成员 ID 不能重复。');
  const policy = input.policy ?? existing?.policy ?? (input.subscribers ? 'once' : 'continuous');
  const cooldown = input.cooldown ?? existing?.cooldown ?? 60;
  if (!['once','continuous','cooldown'].includes(policy) || !Number.isInteger(cooldown) || cooldown<1 || cooldown>43200) {
    return fail(400,'请选择提醒方式，冷却时间应为 1–43200 分钟。');
  }
  const notify = mode==='live' && (input.notifyRestock ?? Boolean(existing?.notifyRestock));
  if (typeof notify!=='boolean') return fail(400,'请核对通知开关。');
  if (notify && !wecomWebhook(env)) return fail(409,'请先在 Cloudflare 配置企业微信 Webhook。');
  const peopleJson = JSON.stringify(people);
  const requester = people.map(p=>p.name).join('、');
  const allExpired = people.length>0 && people.every(p=>p.expiresAt && p.expiresAt<=now);
  if (input.restore===true && allExpired) return fail(400,'恢复前请修改已到期的有效期。');
  if (allExpired && !existing) return fail(400,'请至少保留一位有效期内的需求人。');
  const fields = [Number(notify),requester,peopleJson,policy,cooldown];
  try {
    if (existing) {
      const item = normalize(input,mode);
      if (!item) return fail(400,'请核对规格编码、资源池、可用区和硬件参数。');
      const {flavor,region,regionId,zone,cpu,ram} = item;
      const changed = flavor.toLowerCase()!==existing.flavor.toLowerCase() || regionId!==existing.regionId || zone.toLowerCase()!==existing.zone.toLowerCase();
      const reset = changed ? ",status='unknown',confirmed=NULL,checkedAt=NULL,scheduleAnchor=NULL,detail='',gpuLabel=NULL,lastSuccess=NULL,lastSentAt=NULL,failures=0" : '';
      const restore = input.restore===true && !allExpired;
      const enabled = restore ? 1 : existing.enabled;
      const archivedAt = restore ? null : existing.archivedAt;
      const update = db.prepare(`UPDATE monitors SET flavor=?,region=?,regionId=?,zone=?,cpu=?,ram=?,notifyRestock=?,requester=?,
        subscribers=?,policy=?,cooldown=?,enabled=?,archivedAt=?,revision=revision+1,lease=NULL,leaseUntil=0${reset}
        WHERE id=? AND revision=?`).bind(flavor,region,regionId,zone,cpu,ram,...fields,enabled,archivedAt,id,existing.revision);
      const [saved] = await db.batch([update,cancel()]);
      return saved.meta.changes ? json({id}) : conflict();
    }
    const list = input.items ?? [input];
    if (!Array.isArray(list) || !list.length || list.length>40) return fail(400,'每批可添加 1–40 个监控项。');
    const items = [];
    for (const raw of list) {
      const item = raw && normalize(raw,mode);
      if (!item) return fail(400,'请核对规格编码、资源池、可用区和硬件参数。');
      items.push({...item,id:crypto.randomUUID()});
    }
    const saved = await db.prepare(`INSERT INTO monitors
        (id,scope,mode,flavor,region,regionId,zone,cpu,ram,createdAt,notifyRestock,requester,subscribers,policy,cooldown)
      SELECT value->>'id',?,?,value->>'flavor',value->>'region',value->>'regionId',value->>'zone',value->>'cpu',value->>'ram',?,?,?,?,?,?
      FROM json_each(?) WHERE (SELECT COUNT(*) FROM monitors WHERE scope=? AND mode=?) + ? <= 40`)
      .bind(scope,mode,now,...fields,JSON.stringify(items),scope,mode,items.length).run();
    return saved.meta.changes ? json({id:items[0].id,count:items.length},201) : fail(409,'每种模式最多保存 40 个监控项。');
  } catch (error) {
    if (String(error).includes('UNIQUE constraint failed')) return fail(409,'批次中有重复规格或已有同一监控。请在已有监控中添加需求人。');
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
  const anchor = due ? Math.floor(scheduledTime/60000)*60000 : null;
  const cutoff = due ? anchor - await interval(env)*60000 : now - (mode === 'live' ? 10000 : 0);
  const lease = crypto.randomUUID();
  // Keep the lease until the slowest eight groups of five requests have finished.
  const leaseMs = 360000;
  const monitors = await rows(db.prepare(`UPDATE monitors SET lease=?,leaseUntil=? WHERE id IN (
    SELECT id FROM monitors WHERE scope=? AND mode=? AND enabled=1 AND archivedAt IS NULL AND leaseUntil<=?
    AND (subscribers IS NULL OR json_array_length(subscribers)=0 OR EXISTS (
      SELECT 1 FROM json_each(monitors.subscribers) WHERE value->>'expiresAt' IS NULL OR value->>'expiresAt'>?
    ))
    AND (${clock} IS NULL OR ${clock}<=?) ORDER BY checkedAt,createdAt LIMIT 40
  ) RETURNING *`).bind(lease,now+leaseMs,scope,mode,now,now,cutoff));

  const results = [];
  // Reserve up to five outbound requests for WeCom on Workers with a 50-request limit.
  const retryBudget = {remaining:45-monitors.length};
  for (let index=0; index<monitors.length; index+=5) {
    const next = await Promise.all(monitors.slice(index,index+5).map(async monitor=>{
      const started = Date.now();
      const outcome = mode === 'demo' ? demoCheck(monitor) : await lookup(monitor,secrets,retryBudget);
      const confirmed = ['available','soldout'].includes(outcome.status) ? outcome.status : null;
      return {id:monitor.id,event:crypto.randomUUID(),confirmed,at:Date.now(),duration:Date.now()-started,...outcome};
    }));
    results.push(...next);
  }
  const statements = [];
  if (results.length) {
    const payload = JSON.stringify(results);
    const from = `WITH results AS (SELECT value->>'id' AS id,value->>'event' AS event,value->>'confirmed' AS confirmed,
      value->>'status' AS status,value->>'at' AS at,value->>'detail' AS detail,value->>'gpuLabel' AS gpuLabel FROM json_each(?))`;
    statements.push(db.prepare(`${from} INSERT INTO events (id,scope,mode,flavor,region,zone,status,at,gpuLabel,monitorId)
      SELECT r.event,m.scope,m.mode,m.flavor,m.region,m.zone,r.status,r.at,COALESCE(r.gpuLabel,m.gpuLabel),m.id FROM monitors m JOIN results r ON m.id=r.id
      WHERE m.lease=? AND r.confirmed IS NOT NULL AND (m.confirmed IS NULL OR m.confirmed<>r.confirmed)`).bind(payload,lease));
    if (mode === 'live') {
      statements.push(db.prepare(`INSERT INTO check_log (id,monitorId,at,status,duration,attempts,reason)
        SELECT j.value->>'event',m.id,j.value->>'at',j.value->>'status',j.value->>'duration',j.value->>'attempts',
          CASE WHEN j.value->>'confirmed' IS NULL THEN j.value->>'detail' END
        FROM json_each(?) j JOIN monitors m ON m.id=j.value->>'id' WHERE m.lease=?`).bind(payload,lease));
      statements.push(db.prepare(`${from} UPDATE wecom_outbox SET completedAt=?,outcome='cancelled' WHERE completedAt IS NULL AND monitorId IN (
        SELECT m.id FROM monitors m JOIN results r ON m.id=r.id WHERE m.lease=? AND r.confirmed='soldout'
      )`).bind(payload,now,lease));
      if (wecomWebhook(env)) {
        statements.push(db.prepare(`${from} INSERT INTO wecom_outbox (id,monitorId,nextAttemptAt,revision)
          SELECT r.event,m.id,r.at,m.revision FROM monitors m JOIN results r ON m.id=r.id
          WHERE m.lease=? AND m.notifyRestock=1 AND m.confirmed='soldout' AND r.confirmed='available'
            AND (m.policy<>'cooldown' OR m.lastSentAt IS NULL OR r.at>=m.lastSentAt+m.cooldown*60000)`).bind(payload,lease));
      }
    }
    statements.push(db.prepare(`${from} UPDATE monitors SET status=r.status,confirmed=COALESCE(r.confirmed,monitors.confirmed),gpuLabel=COALESCE(r.gpuLabel,monitors.gpuLabel),
      detail=r.detail,checkedAt=r.at,lastSuccess=CASE WHEN r.confirmed IS NOT NULL THEN r.at ELSE lastSuccess END,
      failures=CASE WHEN r.confirmed IS NULL THEN failures+1 ELSE 0 END,scheduleAnchor=COALESCE(?,r.at),lease=NULL,leaseUntil=0
      FROM results r WHERE monitors.id=r.id AND monitors.lease=?`).bind(payload,anchor,lease));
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
  if (path==='/api/history' && request.method==='GET') {
    const days = url.searchParams.get('days')==='30' ? 30 : 7;
    const since = Date.now()-days*86400000;
    const history = await rows(env.DB.prepare(`WITH periods AS (
      SELECT flavor,region,zone,gpuLabel,status,at,
        LEAD(at) OVER (PARTITION BY flavor,region,zone ORDER BY at,rowid) AS untilAt
      FROM events WHERE scope=? AND mode=?
    ) SELECT * FROM periods WHERE at>=? OR (status='available' AND COALESCE(untilAt,?)>=?)
      ORDER BY at DESC LIMIT 500`).bind(scope,mode,since,Date.now(),since));
    return json({history});
  }
  if (actor.role !== 'admin') return fail(403,'只有管理员可以修改监控配置。');
  if (path==='/api/operations' && request.method==='GET') return operations(env);
  if (path==='/api/notifications' && request.method==='POST' && mode==='live') return notificationAction(request,env);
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
