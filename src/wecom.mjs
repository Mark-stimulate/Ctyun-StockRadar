import {documentedGpuLabel} from './flavor.mjs';

const webhookPattern = /^https:\/\/qyapi\.weixin\.qq\.com\/cgi-bin\/webhook\/send\?key=[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;
const retryDelays = [5,15,30];

export function wecomWebhook(env) {
  const value = typeof env.WECOM_WEBHOOK_URL === 'string' ? env.WECOM_WEBHOOK_URL.trim() : '';
  return webhookPattern.test(value) ? value : null;
}

function message(job,dashboardUrl) {
  const simulated = job.mode === 'test';
  if (job.monitorId === null && !simulated) return '【云栈测试】这是一条企业微信补货通知测试消息。';
  const beijing = new Date(job.at+8*3600000).toISOString().slice(0,16).replace('T',' ');
  const region = job.region.replace(/\s+/g,' ');
  const gpuLabel = job.gpuLabel ?? documentedGpuLabel(job.flavor);
  const flavor = gpuLabel ? `${gpuLabel}（${job.flavor}）` : job.flavor;
  const lines = [simulated ? '【云栈模拟补货通知】规格已恢复有货' : '【云栈补货通知】规格已恢复有货',`规格：${flavor}`,`资源池：${region}`,
    `可用区：${job.zone || '不限'}`,`检查时间：${beijing}（北京时间）`];
  if (job.requester) lines.push(`需求人：${job.requester}`);
  if (typeof dashboardUrl === 'string' && /^https:\/\/[^\s@]{1,250}$/.test(dashboardUrl)) lines.push(`查看监控：${dashboardUrl}`);
  if (simulated) lines.push('此消息用于测试，库存为模拟数据。');
  return lines.join('\n');
}

async function send(url,content) {
  try {
    const response = await fetch(url,{
      method:'POST',redirect:'manual',signal:AbortSignal.timeout(5000),
      headers:{'Content-Type':'application/json'},body:JSON.stringify({msgtype:'text',text:{content}}),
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

export async function drainWeCom(env) {
  const url = wecomWebhook(env);
  if (!url) return;
  const db = env.DB;
  const now = Date.now();
  // Each scheduled run can already make up to 40 inventory requests.
  const limit = 5;
  const {results:jobs} = await db.prepare(`UPDATE wecom_outbox SET attempts=attempts+1,leaseUntil=? WHERE id IN (
    SELECT q.id FROM wecom_outbox q WHERE q.completedAt IS NULL AND q.nextAttemptAt<=? AND q.leaseUntil<=?
      AND ((q.monitorId IS NULL AND q.attempts=0) OR (q.monitorId IS NOT NULL AND q.attempts<=?))
    ORDER BY q.monitorId IS NOT NULL,q.nextAttemptAt LIMIT ?
  ) RETURNING id,monitorId,attempts,
    (SELECT requester FROM monitors WHERE monitors.id=wecom_outbox.monitorId) AS requester,
    (SELECT mode FROM events WHERE events.id=wecom_outbox.id) AS mode,
    (SELECT flavor FROM events WHERE events.id=wecom_outbox.id) AS flavor,
    (SELECT gpuLabel FROM events WHERE events.id=wecom_outbox.id) AS gpuLabel,
    (SELECT region FROM events WHERE events.id=wecom_outbox.id) AS region,
    (SELECT zone FROM events WHERE events.id=wecom_outbox.id) AS zone,
    (SELECT at FROM events WHERE events.id=wecom_outbox.id) AS at`)
    .bind(now+120000,now,now,retryDelays.length,limit).all();
  if (!jobs.length) return;

  const updates = await Promise.all(jobs.map(async job=>{
    const result = await send(url,message(job,env.WECOM_DASHBOARD_URL));
    const at = Date.now();
    const delay = job.monitorId && result.retry ? retryDelays[job.attempts-1] : null;
    if (result.outcome !== 'sent') console.warn({message:'企微通知未确认送达',outcome:result.outcome});
    return db.prepare(`UPDATE wecom_outbox SET nextAttemptAt=?,leaseUntil=0,completedAt=?,outcome=? WHERE id=? AND attempts=?`)
      .bind(delay ? at+delay*60000 : at,delay ? null : at,result.outcome,job.id,job.attempts);
  }));
  await db.batch(updates);
}

export function cleanWeComOutbox(env) {
  return env.DB.prepare('DELETE FROM wecom_outbox WHERE nextAttemptAt<? AND leaseUntil<?')
    .bind(Date.now()-30*86400000,Date.now()).run();
}
