const encode = value => new TextEncoder().encode(value);
const api = 'https://ctecs-global.ctapi.ctyun.cn/v4/ecs/flavor/list';

async function hmac(key, value) {
  const signingKey = await crypto.subtle.importKey('raw', key, {name:'HMAC', hash:'SHA-256'}, false, ['sign']);
  return crypto.subtle.sign('HMAC', signingKey, encode(value));
}

export async function signRequest(body, accessKey, secretKey, now = Date.now(), id = crypto.randomUUID()) {
  const date = new Date(now + 8 * 3600000).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const digest = await crypto.subtle.digest('SHA-256', encode(body));
  const hex = Array.from(new Uint8Array(digest), byte=>byte.toString(16).padStart(2,'0')).join('');
  const keyDate = await hmac(encode(secretKey), date);
  const keyAccess = await hmac(keyDate, accessKey);
  const keyDay = await hmac(keyAccess, date.slice(0,8));
  const signature = await hmac(keyDay, `ctyun-eop-request-id:${id}\neop-date:${date}\n\n\n${hex}`);
  return {
    'Content-Type':'application/json',
    'ctyun-eop-request-id':id,
    'Eop-date':date,
    'Eop-Authorization':`${accessKey} Headers=ctyun-eop-request-id;eop-date Signature=${btoa(String.fromCharCode(...new Uint8Array(signature)))}`,
  };
}

export function readAvailability(payload, monitor) {
  if (String(payload?.statusCode) !== '800') {
    const code = String(payload?.errorCode || payload?.statusCode || '');
    return {status:'error',detail:/^[\w.-]{1,64}$/.test(code) ? `天翼云返回错误（${code}）。请检查凭据权限、资源池 ID 和可用区编码。` : '天翼云返回了无法识别的响应。'};
  }
  const list = payload.returnObj?.flavorList;
  if (!Array.isArray(list)) return {status:'error',detail:'天翼云响应缺少规格列表。'};
  const matches = list.filter(row=>String(row?.flavorName ?? '').toLowerCase() === monitor.flavor.toLowerCase());
  if (!matches.length) return {status:'unknown',detail:'指定范围未返回该规格。请核对规格编码和可用区。'};
  if (matches.some(row=>row.available === true)) return {status:'available',detail:'天翼云接口确认该规格可售。'};
  if (matches.every(row=>row.available === false)) return {status:'soldout',detail:'天翼云接口确认该规格已售罄。'};
  return {status:'unknown',detail:'天翼云接口未明确返回该规格的可售状态。'};
}

export async function lookup(monitor, env, fetcher = fetch) {
  const request = {regionID:monitor.regionId, flavorName:monitor.flavor};
  if (monitor.zone) request.azName = monitor.zone;
  const body = JSON.stringify(request);
  const headers = await signRequest(body,env.CTYUN_AK,env.CTYUN_SK);
  try {
    const response = await fetcher(api,{method:'POST',headers,body,redirect:'error',signal:AbortSignal.timeout(9000)});
    if (!response.ok) return {status:'error',detail:`天翼云接口返回 HTTP ${response.status}。`};
    return readAvailability(await response.json(), monitor);
  } catch {
    return {status:'error',detail:'未能读取天翼云接口。请稍后重试。'};
  }
}
