import {activePeople,expired} from './subscriptions.mjs';
import {fail,json,readJson} from './http.mjs';
import {documentedGpuLabel} from './flavor.mjs';

const webhookPattern = /^https:\/\/qyapi\.weixin\.qq\.com\/cgi-bin\/webhook\/send\?key=[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;
const retryDelays = [5,15,30];

export function wecomWebhook(env) {
  const value = typeof env.WECOM_WEBHOOK_URL === 'string' ? env.WECOM_WEBHOOK_URL.trim() : '';
  return webhookPattern.test(value) ? value : null;
}

function message(job) {
  const simulated = job.mode === 'test';
  if (job.monitorId === null && !simulated) return '【云栈测试】这是一条企业微信补货通知测试消息。';
  const beijing = new Date(job.at+8*3600000).toISOString().slice(0,16).replace('T',' ');
  const region = job.region.replace(/\s+/g,' ');
  const gpuLabel = job.gpuLabel ?? documentedGpuLabel(job.flavor);
  const flavor = gpuLabel ? `${gpuLabel}（${job.flavor}）` : job.flavor;
  const lines = [simulated ? '【云栈模拟补货通知】规格已恢复有货' : '【云栈补货通知】规格已恢复有货',`规格：${flavor}`,`资源池：${region}`,
    `可用区：${job.zone || '不限'}`,`检查时间：${beijing}（北京时间）`];
  if (job.requester) lines.push(`需求人：${job.requester}`);
  if (simulated) lines.push('此消息用于测试，库存为模拟数据。');
  return lines.join('\n');
}

async function send(url,content,mentions=[]) {
  try {
    const response = await fetch(url,{
      method:'POST',redirect:'manual',signal:AbortSignal.timeout(5000),
      headers:{'Content-Type':'application/json'},body:JSON.stringify({msgtype:'text',text:{content,mentioned_list:mentions}}),
    });
    if (!response.ok) return {outcome:`http_${response.status}`,retry:response.status === 429};
    const result = await response.json();
    if (result?.errcode === 0) return {outcome:'sent'};
    if (Number.isSafeInteger(result?.errcode)) return {outcome:`wecom_${result.errcode}`,retry:true};
    return {outcome:'unknown_response'};
  } catch {
    return {outcome:'unconfirmed'};
  }
}

async function deliver(db,url,job) {
  const simulated = job.mode==='test';
  const monitor = job.monitorId && await db.prepare("SELECT * FROM monitors WHERE id=? AND scope='team' AND mode='live'").bind(job.monitorId).first();
  const people = monitor ? activePeople(monitor) : [];
  const recipients = people.map(person=>person.name).join('、');
  const mentions = simulated ? [] : people.map(person=>person.userId).filter(Boolean);
  const stale = !simulated && job.monitorId && (!monitor || !monitor.enabled || monitor.archivedAt ||
    monitor.revision!==job.revision || !monitor.notifyRestock || monitor.confirmed!=='available' || expired(monitor));
  const result = stale ? {outcome:'cancelled'} : await send(url,message({...job,requester:recipients}),mentions);
  const at = Date.now();
  const delay = !simulated && job.monitorId && result.retry ? retryDelays[job.attempts-1] : null;
  if (!['sent','cancelled'].includes(result.outcome)) console.warn({message:'企微通知未确认送达',outcome:result.outcome});
  const updates = [
    db.prepare(`UPDATE wecom_outbox SET nextAttemptAt=?,leaseUntil=0,completedAt=?,outcome=?,recipients=?,lastAttemptAt=?
      WHERE id=? AND attempts=? AND completedAt IS NULL`)
      .bind(delay ? at+delay*60000 : at,delay ? null : at,result.outcome,recipients,at,job.id,job.attempts),
  ];
  if (monitor && !simulated && result.outcome==='sent') {
    updates.push(db.prepare(`UPDATE monitors SET lastSentAt=?,
      archivedAt=CASE WHEN policy='once' THEN ? ELSE archivedAt END,
      enabled=CASE WHEN policy='once' THEN 0 ELSE enabled END,
      revision=revision+CASE WHEN policy='once' THEN 1 ELSE 0 END
      WHERE id=? AND revision=? AND EXISTS(SELECT 1 FROM wecom_outbox WHERE id=? AND outcome='sent')`)
      .bind(at,at,monitor.id,job.revision,job.id));
  }
  await db.batch(updates);
  return result.outcome;
}

export async function drainWeCom(env,onlyId=null) {
  const url = wecomWebhook(env);
  if (!url) return;
  const db = env.DB;
  const now = Date.now();
  const {results:jobs} = await db.prepare(`UPDATE wecom_outbox SET attempts=attempts+1,leaseUntil=? WHERE id IN (
    SELECT q.id FROM wecom_outbox q JOIN events e ON e.id=q.id
    WHERE q.completedAt IS NULL AND q.nextAttemptAt<=? AND q.leaseUntil<=?
      AND ((? IS NULL AND e.mode='live' AND q.monitorId IS NOT NULL) OR q.id=?)
      AND ((e.mode='test' AND q.attempts=0) OR (e.mode='live' AND (q.attempts<=? OR q.id=?)))
    ORDER BY q.nextAttemptAt LIMIT 5
  ) RETURNING id,monitorId,attempts,revision,
    (SELECT mode FROM events WHERE events.id=wecom_outbox.id) AS mode,
    (SELECT flavor FROM events WHERE events.id=wecom_outbox.id) AS flavor,
    (SELECT gpuLabel FROM events WHERE events.id=wecom_outbox.id) AS gpuLabel,
    (SELECT region FROM events WHERE events.id=wecom_outbox.id) AS region,
    (SELECT zone FROM events WHERE events.id=wecom_outbox.id) AS zone,
    (SELECT at FROM events WHERE events.id=wecom_outbox.id) AS at`)
    .bind(now+120000,now,now,onlyId,onlyId,retryDelays.length,onlyId).all();
  const outcomes = await Promise.all(jobs.map(job=>deliver(db,url,job)));
  return outcomes[0];
}

export async function notificationAction(request,env) {
  const input = await readJson(request);
  if (!input || input.confirm!==true || !['test','resend'].includes(input.action) || typeof input.id!=='string') {
    return fail(400,'请确认发送操作。');
  }
  if (!wecomWebhook(env)) return fail(409,'请先配置企业微信 Webhook。');
  const db = env.DB;
  const now = Date.now();
  let eventId = input.id;
  if (input.action==='test') {
    if (typeof input.nonce!=='string' || !/^[a-f0-9-]{36}$/.test(input.nonce)) return fail(400,'请重新确认测试。');
    eventId = 'test-'+input.nonce;
    const [event] = await db.batch([
      db.prepare(`INSERT OR IGNORE INTO events (id,scope,mode,flavor,region,zone,status,at,gpuLabel,monitorId)
        SELECT ?,scope,'test',flavor,region,zone,'available',?,gpuLabel,id FROM monitors
        WHERE id=? AND scope='team' AND mode='live'
        AND NOT EXISTS (SELECT 1 FROM events WHERE mode='test' AND at>?)`).bind(eventId,now,input.id,now-60000),
      db.prepare(`INSERT OR IGNORE INTO wecom_outbox (id,monitorId,nextAttemptAt)
        SELECT id,monitorId,at FROM events WHERE id=? AND mode='test' AND at=?`).bind(eventId,now),
    ]);
    if (!event.meta.changes) return fail(409,'测试已提交、监控已删除或距离上次测试不足一分钟。');
  } else {
    const queued = await db.prepare(`UPDATE wecom_outbox SET completedAt=NULL,nextAttemptAt=?,leaseUntil=0,
      outcome=NULL WHERE id=? AND completedAt IS NOT NULL AND attempts=? AND outcome NOT IN ('sent','cancelled')
      AND EXISTS (SELECT 1 FROM events e JOIN monitors m ON m.id=wecom_outbox.monitorId
        WHERE e.id=wecom_outbox.id AND e.mode='live' AND m.mode='live' AND m.scope='team'
        AND m.notifyRestock=1 AND m.enabled=1 AND m.status='available' AND m.confirmed='available' AND m.revision=wecom_outbox.revision
        AND NOT EXISTS (SELECT 1 FROM events newer WHERE newer.monitorId=m.id AND newer.mode='live' AND newer.at>e.at))`)
      .bind(now,eventId,input.attempts ?? -1).run();
    if (!queued.meta.changes) return fail(409,'通知已处理或库存状态已变，请刷新记录。');
  }
  const outcome = await drainWeCom(env,eventId);
  return json({outcome:outcome ?? 'pending'});
}

export async function operations(env) {
  const db = env.DB;
  const since = Date.now()-86400000;
  const [health,log,alerts] = await Promise.all([
    db.prepare(`SELECT COUNT(*) AS checks,SUM(status IN ('available','soldout')) AS successful,
      ROUND(AVG(duration)) AS latency,SUM(attempts-1) AS retries FROM check_log WHERE at>=?`).bind(since).first(),
    db.prepare(`SELECT c.at,c.attempts,c.reason,m.flavor,m.region FROM check_log c JOIN monitors m ON m.id=c.monitorId
      WHERE c.reason IS NOT NULL AND c.at>=? ORDER BY c.at DESC LIMIT 10`).bind(since).all(),
    db.prepare(`SELECT q.id,q.attempts,q.outcome,q.completedAt,q.nextAttemptAt,q.lastAttemptAt,q.recipients,
      e.mode,e.flavor,e.region,e.zone,e.at FROM wecom_outbox q JOIN events e ON e.id=q.id
      WHERE e.scope='team' AND e.mode IN ('live','test') ORDER BY e.at DESC LIMIT 100`).all(),
  ]);
  return json({health,log:log.results,alerts:alerts.results});
}

export function cleanWeComOutbox(env) {
  const cutoff = Date.now()-30*86400000;
  return env.DB.batch([
    env.DB.prepare("UPDATE wecom_outbox SET completedAt=?,outcome='unconfirmed' WHERE completedAt IS NULL AND leaseUntil>0 AND leaseUntil<=? AND (attempts>=4 OR id IN (SELECT id FROM events WHERE mode='test'))").bind(Date.now(),Date.now()),
    env.DB.prepare('DELETE FROM wecom_outbox WHERE completedAt<?').bind(cutoff),
    env.DB.prepare("DELETE FROM events WHERE mode='test' AND at<?").bind(cutoff),
    env.DB.prepare('DELETE FROM check_log WHERE at<?').bind(Date.now()-2*86400000),
  ]);
}
