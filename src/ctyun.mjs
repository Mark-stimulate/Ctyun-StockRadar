import {apiGpuLabel,documentedGpuLabel} from './flavor.mjs';

const encode = value => new TextEncoder().encode(value);
const origin = 'https://ctecs-global.ctapi.ctyun.cn';
const flavorsPath = '/v4/ecs/flavor/list';

async function hmac(key, value) {
  const signingKey = await crypto.subtle.importKey('raw', key, {name:'HMAC', hash:'SHA-256'}, false, ['sign']);
  return crypto.subtle.sign('HMAC', signingKey, encode(value));
}
export async function signRequest(body, accessKey, secretKey, now = Date.now(), id = crypto.randomUUID(), query = '') {
  const date = new Date(now + 8 * 3600000).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const digest = await crypto.subtle.digest('SHA-256', encode(body));
  const hex = Array.from(new Uint8Array(digest), byte=>byte.toString(16).padStart(2,'0')).join('');
  const keyDate = await hmac(encode(secretKey), date);
  const keyAccess = await hmac(keyDate, accessKey);
  const keyDay = await hmac(keyAccess, date.slice(0,8));
  const signature = await hmac(keyDay, `ctyun-eop-request-id:${id}\neop-date:${date}\n\n${query}\n${hex}`);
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
    return {status:'error',detail:/^[\w.-]{1,64}$/.test(code) ? `天翼云返回错误（${code}）。请检查凭据权限和所选资源池。` : '天翼云返回了无法识别的响应。'};
  }
  const list = payload.returnObj?.flavorList;
  if (!Array.isArray(list)) return {status:'error',detail:'天翼云响应缺少规格列表。'};
  const matches = list.filter(row=>String(row?.flavorName ?? '').toLowerCase() === monitor.flavor.toLowerCase());
  if (!matches.length) return {status:'unknown',detail:'指定范围未返回该规格。请核对规格编码和可用区。'};
  const labels = new Set(matches.map(apiGpuLabel).filter(Boolean));
  const gpuLabel = documentedGpuLabel(monitor.flavor) ?? (labels.size === 1 ? [...labels][0] : null);
  if (matches.some(row=>row.available === true)) return {status:'available',detail:'天翼云接口确认该规格可售。',gpuLabel};
  if (matches.every(row=>row.available === false)) return {status:'soldout',detail:'天翼云接口确认该规格已售罄。',gpuLabel};
  return {status:'unknown',detail:'天翼云接口未明确返回该规格的可售状态。',gpuLabel};
}

async function requestCtyun(path, params, env, method = 'GET', fetcher = fetch) {
  const url = new URL(path,origin);
  const body = method === 'POST' ? JSON.stringify(params) : undefined;
  if (method === 'GET') url.search = new URLSearchParams(params).toString();
  const headers = await signRequest(body ?? '',env.CTYUN_AK,env.CTYUN_SK,Date.now(),crypto.randomUUID(),url.search.slice(1));
  let response;
  try {
    // Workers support manual redirects. Keep signed headers on the configured origin.
    response = await fetcher(url.href,{method,headers,body,redirect:'manual',signal:AbortSignal.timeout(9000)});
  } catch (error) {
    const timeout = error.name === 'TimeoutError' || error.name === 'AbortError';
    throw Object.assign(new Error(timeout ? '天翼云请求超时（9 秒）。' : '暂时无法连接天翼云，请稍后重试。'),{retry:true});
  }
  if (!response.ok) {
    let code = '';
    if (response.status === 530) {
      const body = await response.text().catch(()=>'');
      const match = body.match(/(?:error(?:\s+code)?[\s:<>"=-]*)(1\d{3})\b/i);
      if (match) code = `（错误码 ${match[1]}）`;
    }
    throw Object.assign(new Error(`天翼云接口返回 HTTP ${response.status}${code}。`),{
      retry:response.status === 408 || response.status === 429 || response.status >= 500,
    });
  }
  try { return await response.json(); }
  catch { throw new Error('天翼云返回了无法识别的响应。'); }
}

function catalogRows(payload,key) {
  if (String(payload?.statusCode) !== '800') {
    const code = String(payload?.errorCode || payload?.statusCode || '');
    throw new Error(/^[\w.-]{1,64}$/.test(code) ? `天翼云查询失败（${code}）。请检查 API 密钥和查询权限。` : '天翼云目录查询失败，请重试。');
  }
  const rows = payload.returnObj?.[key];
  if (!Array.isArray(rows)) throw new Error('天翼云返回的目录数据不完整。');
  return rows;
}

const cloudId = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(value);
const flavorCode = value => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,99}$/.test(value);
const byName = (a,b) => a.name.localeCompare(b.name,'zh-CN',{numeric:true});
const hardware = value => Number.isInteger(value) && value>0 && value<=16384 ? value : null;

export async function listRegions(env) {
  const payload = await requestCtyun('/v4/region/list-regions',{},env);
  const regions = new Map();
  for (const row of catalogRows(payload,'regionList')) {
    if (!cloudId(row?.regionID) || typeof row.regionName !== 'string' || !row.regionName.trim() || row.openapiAvailable === false) continue;
    regions.set(row.regionID,{id:row.regionID,name:row.regionName.trim(),parent:typeof row.regionParent === 'string' ? row.regionParent.trim() : ''});
  }
  return [...regions.values()].sort(byName);
}

export async function listZones(regionId,env) {
  const payload = await requestCtyun('/v4/region/get-zones',{regionID:regionId},env);
  const zones = catalogRows(payload,'zoneList');
  if (!zones.length) return [{id:'default',name:'默认可用区'}];
  return [...new Map(zones.filter(row=>cloudId(row?.name)).map(row=>[
    row.name,{id:row.name,name:row.azDisplayName?.trim() || (row.name === 'default' ? '默认可用区' : row.name)},
  ])).values()].sort(byName);
}

export async function listFlavors(regionId,zone,env) {
  const params = {regionID:regionId};
  if (zone) params.azName = zone;
  const payload = await requestCtyun(flavorsPath,params,env,'POST');
  const flavors = new Map();
  for (const row of catalogRows(payload,'flavorList')) {
    if (!flavorCode(row?.flavorName)) continue;
    const id = row.flavorName.toLowerCase();
    const previous = flavors.get(id);
    const available = row.available === true || previous?.available === true ? true
      : row.available === false && (!previous || previous.available === false) ? false : null;
    const labels = previous?.labels ?? new Set();
    const label = apiGpuLabel(row);
    if (label) labels.add(label);
    flavors.set(id,{
      id:row.flavorName,name:row.flavorName,cpu:hardware(row.flavorCPU) ?? previous?.cpu ?? null,
      ram:hardware(row.flavorRAM) ?? previous?.ram ?? null,available,labels,
    });
  }
  return [...flavors.values()].map(({labels,...row})=>({
    ...row,gpuLabel:documentedGpuLabel(row.id) ?? (labels.size === 1 ? [...labels][0] : null),
  })).sort(byName);
}

export async function lookup(monitor, env, retryBudget, fetcher = fetch) {
  const request = {regionID:monitor.regionId, flavorName:monitor.flavor};
  if (monitor.zone) request.azName = monitor.zone;
  const delays = [3000,8000];
  for (let attempt=0; ; attempt++) {
    try {
      const payload = await requestCtyun(flavorsPath,request,env,'POST',fetcher);
      return {...readAvailability(payload,monitor),attempts:attempt+1};
    } catch (error) {
      const delay = delays[attempt];
      const retry = error.retry && delay && retryBudget.remaining > 0;
      console.warn({message:'天翼云库存请求失败',attempt:attempt+1,reason:error.message,willRetry:Boolean(retry)});
      if (!retry) return {status:'error',detail:error.message,attempts:attempt+1};
      retryBudget.remaining--;
      await new Promise(resolve=>setTimeout(resolve,delay));
    }
  }
}
