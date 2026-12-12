import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readdir,readFile} from 'node:fs/promises';
import test from 'node:test';
import worker from '../dist/worker.mjs';

const adminPassword = 'fixture-admin-secret';
const viewerPassword = 'fixture-viewer-secret';
const freshPassword = 'fixture-updated-secret';

async function setup() {
  const db = new DatabaseSync(':memory:');
  const directory = new URL('../migrations/',import.meta.url);
  for (const file of (await readdir(directory)).sort()) db.exec(await readFile(new URL(file,directory),'utf8'));
  const DB = {
    prepare(query) {
      const sql = db.prepare(query);
      const statement = params => ({
        first:()=>sql.get(...params) ?? null,
        all:()=>({results:sql.all(...params)}),
        run:()=>({meta:sql.run(...params)}),
      });
      return {...statement([]),bind:(...params)=>statement(params)};
    },
    batch(statements) {
      db.exec('BEGIN');
      try {
        const result = statements.map(statement=>statement.run());
        db.exec('COMMIT');
        return result;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
  };
  const env = {DB,ADMIN_PASSWORD:adminPassword,MONITOR_SECRET_KEY:btoa('0123456789abcdef0123456789abcdef')};
  function request(path,method='GET',body,cookie,headers={}) {
    return worker.fetch(new Request('https://test.example'+path,{
      method,body:method === 'GET' ? undefined : JSON.stringify(body),headers:{'Content-Type':'application/json',...(cookie ? {Cookie:cookie} : {}),...headers},
    }),env);
  }
  async function login(username,password) {
    const res = await request('/api/session','POST',{username,password});
    assert.equal(res.status,200);
    const raw = res.headers.get('Set-Cookie');
    assert.match(raw,/Secure; HttpOnly; SameSite=Strict/);
    return raw.split(';',1)[0];
  }
  return {db,env,request,login};
}

test('team accounts share live inventory with enforced read-only access',async ()=>{
  const {db,env,request,login} = await setup();
  try {
    assert.match(await (await request('/')).text(),/云栈/);
    assert.equal((await request('/api/dashboard')).status,401);
    assert.equal((await request('/api/session','POST',{username:'admin',password:adminPassword},null,{Origin:'https://other.example'})).status,403);
    const admin = await login('admin',adminPassword);
    assert.equal((await request('/api/accounts','POST',{username:'colleague',password:viewerPassword},admin)).status,201);
    const viewer = await login('colleague',viewerPassword);
    const monitor = {region:'华东1',flavor:'c7.large.2',regionId:'testpool',zone:'testzone'};
    assert.equal((await request('/api/monitors','POST',monitor,admin)).status,201);
    const shared = await (await request('/api/dashboard?mode=demo','GET',null,viewer)).json();
    assert.equal(shared.monitors.length,1);
    assert.equal(shared.monitors[0].flavor,monitor.flavor);
    assert.equal((await request('/api/accounts','GET',null,viewer)).status,403);
    assert.equal((await request('/api/monitors','POST',monitor,viewer)).status,403);
    assert.equal((await request('/api/credentials','PUT',{accessKey:'fake-key',secretKey:'fixture-secret-key'},viewer)).status,403);
    assert.equal((await request('/api/credentials','PUT',{accessKey:'fake-key',secretKey:'fixture-secret-key'},admin)).status,200);
    const stored = db.prepare("SELECT value FROM metadata WHERE key='ctyun-credentials:team'").get().value;
    assert.doesNotMatch(stored,/fixture-secret-key/);
    assert.equal((await request('/api/accounts','PATCH',{username:'colleague',enabled:false},admin)).status,200);
    assert.equal((await request('/api/dashboard','GET',null,viewer)).status,401);
    assert.equal((await request('/api/session','POST',{username:'colleague',password:viewerPassword})).status,401);
    env.ADMIN_PASSWORD = 'new-fixture-admin-secret';
    assert.equal((await request('/api/dashboard','GET',null,admin)).status,401);
  } finally { db.close(); }
});

test('changing and resetting a password invalidates stale team sessions',async ()=>{
  const {db,request,login} = await setup();
  try {
    const admin = await login('admin',adminPassword);
    await request('/api/accounts','POST',{username:'colleague',password:viewerPassword},admin);
    const first = await login('colleague',viewerPassword);
    const second = await login('colleague',viewerPassword);
    assert.equal((await request('/api/me/password','PUT',{currentPassword:viewerPassword,password:freshPassword},first)).status,200);
    assert.equal((await request('/api/dashboard','GET',null,second)).status,401);
    assert.equal((await request('/api/dashboard','GET',null,first)).status,200);
    assert.equal((await request('/api/session','POST',{username:'colleague',password:viewerPassword})).status,401);
    const next = await login('colleague',freshPassword);
    await request('/api/accounts','PATCH',{username:'colleague',password:viewerPassword},admin);
    assert.equal((await request('/api/dashboard','GET',null,next)).status,401);
    const loggedIn = await login('colleague',viewerPassword);
    assert.equal((await request('/api/session','DELETE',null,loggedIn)).status,200);
    assert.equal((await request('/api/dashboard','GET',null,loggedIn)).status,401);
  } finally { db.close(); }
});

test('scheduled inventory checks respect the saved interval and record confirmed changes once',async ()=>{
  const {db,env,request,login} = await setup();
  const realFetch = globalThis.fetch;
  let inventory = true;
  let calls = 0;
  globalThis.fetch = async (url,options)=>{
    assert.match(url,/^https:\/\/ctecs-global\.ctapi\.ctyun\.cn\//);
    const req = JSON.parse(options.body);
    assert.equal(req.regionID,'east');
    const available = req.flavorName !== 'c7.unknown' ? inventory : null;
    calls++;
    return Response.json({statusCode:800,returnObj:{flavorList:[{flavorName:req.flavorName,available}]}});
  };
  try {
    const admin = await login('admin',adminPassword);
    assert.equal((await request('/api/settings','PUT',{minutes:12},admin)).status,400);
    assert.equal((await request('/api/settings','PUT',{minutes:15},admin)).status,200);
    assert.equal((await (await request('/api/dashboard','GET',null,admin)).json()).interval,15);
    env.CTYUN_AK = 'fixture-ak';
    env.CTYUN_SK = 'fixture-sk';
    for (const flavor of ['c7.large.2','c7.unknown']) {
      assert.equal((await request('/api/monitors','POST',{region:'验证资源池',flavor,regionId:'east'},admin)).status,201);
    }
    const scheduledTime = Math.floor(Date.now()/300000)*300000;
    await worker.scheduled({scheduledTime},env);
    let data = await (await request('/api/dashboard','GET',null,admin)).json();
    assert.equal(data.monitors.find(row=>row.flavor==='c7.large.2').status,'available');
    assert.equal(data.monitors.find(row=>row.flavor==='c7.unknown').status,'unknown');
    assert.equal(data.events.length,1);
    await worker.scheduled({scheduledTime:scheduledTime+10*60000},env);
    assert.equal(calls,2);
    inventory = false;
    await worker.scheduled({scheduledTime:scheduledTime+15*60000},env);
    data = await (await request('/api/dashboard','GET',null,admin)).json();
    assert.equal(calls,4);
    assert.equal(data.events.length,2);
    assert.equal(data.events[0].status,'soldout');
  } finally {
    globalThis.fetch = realFetch;
    db.close();
  }
});

test('WeCom sends only confirmed restocks for opted-in monitors and claims the test once',async ()=>{
  const {db,env,request,login} = await setup();
  const realFetch = globalThis.fetch;
  const webhook = 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=00000000-0000-4000-8000-000000000000';
  const messages = [];
  let available = true;
  let rejectTest = false;
  globalThis.fetch = async (url,options)=>{
    const payload = JSON.parse(options.body);
    if (url === webhook) {
      assert.equal(options.redirect,'manual');
      assert.equal(payload.msgtype,'text');
      messages.push(payload.text.content);
      return Response.json({errcode:rejectTest ? 45009 : 0});
    }
    assert.match(url,/^https:\/\/ctecs-global\.ctapi\.ctyun\.cn\//);
    const gpu = payload.flavorName === 'pn8i.4xlarge.8' ? {gpuType:'L20',gpuVendor:'Nvidia',gpuCount:1} : {};
    return Response.json({statusCode:800,returnObj:{flavorList:[{flavorName:payload.flavorName,available,...gpu}]}});
  };
  try {
    env.CTYUN_AK = 'fixture-ak';
    env.CTYUN_SK = 'fixture-sk';
    const admin = await login('admin',adminPassword);
    const item = {region:'华东1',regionId:'east',zone:'east1',flavor:'p8a.6xlarge.4',notifyRestock:true};
    env.WECOM_WEBHOOK_URL = webhook.replace('.com/','.com.invalid/');
    assert.equal((await request('/api/monitors','POST',item,admin)).status,409);
    env.WECOM_WEBHOOK_URL = webhook;
    env.WECOM_DASHBOARD_URL = 'https://fixture.example/';
    assert.equal((await request('/api/monitors','POST',{...item,requester:'长'.repeat(41)},admin)).status,400);
    const saved = await request('/api/monitors','POST',{...item,requester:' 张同事 ',note:'旧项目'},admin);
    assert.equal(saved.status,201);
    const {id} = await saved.json();
    assert.equal((await request('/api/monitors','POST',{...item,flavor:'pn8i.4xlarge.8',notifyRestock:undefined},admin)).status,201);
    const dashboard = await (await request('/api/dashboard','GET',null,admin)).text();
    assert.equal(JSON.parse(dashboard).wecomConfigured,true);
    const monitor = JSON.parse(dashboard).monitors.find(row=>row.id===id);
    assert.equal(monitor.gpuLabel,'NVIDIA A100 × 1');
    assert.equal(monitor.requester,'张同事');
    assert.doesNotMatch(dashboard,/qyapi|00000000-0000-4000|"note"|旧项目/);
    let scheduledTime = Math.floor(Date.now()/300000)*300000;
    async function check() {
      await worker.scheduled({scheduledTime},env);
      scheduledTime += 300000;
    }
    await check();
    available = false;
    await check();
    available = null;
    await check();
    assert.deepEqual(messages,[]);
    available = true;
    await check();
    await check();
    assert.equal(messages.length,1);
    assert.match(messages[0],/NVIDIA A100 × 1（p8a\.6xlarge\.4）\n资源池：华东1\n可用区：east1\n检查时间：.*北京时间/);
    assert.match(messages[0],/\n需求人：张同事$/);
    assert.doesNotMatch(messages[0],/备注：|旧项目|查看监控：|https?:\/\//);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM wecom_outbox WHERE outcome='sent'").get().count,1);
    const refreshed = await (await request('/api/dashboard','GET',null,admin)).json();
    assert.equal(refreshed.monitors.find(row=>row.flavor==='pn8i.4xlarge.8').gpuLabel,'NVIDIA L20 × 1');
    assert.equal(refreshed.monitors.find(row=>row.flavor==='pn8i.4xlarge.8').requester,'');
    assert.equal(refreshed.events.find(row=>row.flavor==='pn8i.4xlarge.8').gpuLabel,'NVIDIA L20 × 1');

    assert.equal((await request(`/api/monitors/${id}`,'PATCH',{...item,notifyRestock:false},admin)).status,200);
    assert.equal(db.prepare('SELECT requester FROM monitors WHERE id=?').get(id).requester,'张同事');
    assert.equal((await request(`/api/monitors/${id}`,'PATCH',{...item,notifyRestock:false,requester:'李同事'},admin)).status,200);
    assert.equal(db.prepare('SELECT requester FROM monitors WHERE id=?').get(id).requester,'李同事');
    assert.equal((await request(`/api/monitors/${id}`,'PATCH',{...item,notifyRestock:false,requester:''},admin)).status,200);
    assert.equal(db.prepare('SELECT requester FROM monitors WHERE id=?').get(id).requester,'');
    available = false;
    await check();
    available = true;
    await check();
    assert.equal(messages.length,1);

    rejectTest = true;
    const testRequest = {id,action:'test',confirm:true,nonce:crypto.randomUUID()};
    assert.equal((await request('/api/notifications','POST',testRequest,admin)).status,200);
    assert.equal((await request('/api/notifications','POST',testRequest,admin)).status,409);
    await check();
    await check();
    assert.equal(messages.length,2);
    assert.match(messages[1],/^【云栈模拟补货通知】/);
    assert.doesNotMatch(messages[1],/需求人：|备注：|查看监控：|https?:\/\//);
    assert.match(messages[1],/NVIDIA A100 × 1（p8a\.6xlarge\.4）/);
    assert.match(messages[1],/\n此消息用于测试，库存为模拟数据。$/);
    const testJob = db.prepare("SELECT attempts,outcome FROM wecom_outbox WHERE id=?").get('test-'+testRequest.nonce);
    assert.equal(testJob.attempts,1);
    assert.equal(testJob.outcome,'wecom_45009');
  } finally {
    globalThis.fetch = realFetch;
    db.close();
  }
});

test('catalog lists authorized pools, named zones and sold-out flavors',async ()=>{
  const {db,env,request,login} = await setup();
  const nativeFetch = globalThis.fetch;
  const admin = await login('admin',adminPassword);
  const fetches = [];
  try {
    assert.equal((await request('/api/catalog/regions','GET',null,admin)).status,409);
    assert.equal((await request('/api/catalog/zones?regionId=../../x','GET',null,admin)).status,400);
    assert.equal((await request('/api/catalog/regions')).status,401);
    const demo = await (await request('/api/catalog/regions?mode=demo','GET',null,admin)).json();
    assert.ok(demo.items.some(row=>row.name==='华南2'));
    env.CTYUN_AK = 'fixture-ak';
    env.CTYUN_SK = 'fixture-sk';
    globalThis.fetch = async (raw,options)=>{
      const url = new URL(raw);
      assert.equal(url.origin,'https://ctecs-global.ctapi.ctyun.cn');
      assert.equal(options.redirect,'manual');
      assert.match(options.headers['Eop-Authorization'],/^fixture-ak Headers=/);
      fetches.push(url.pathname);
      if (url.pathname.endsWith('list-regions')) {
        assert.equal(options.method,'GET');
        assert.equal(options.body,undefined);
        return Response.json({statusCode:800,returnObj:{regionList:[
          {regionID:'east',regionName:'华东1',regionParent:'江苏',openapiAvailable:true},
          {regionID:'south',regionName:'华南2',regionParent:'广东'},
          {regionID:'disabled',regionName:'不支持 OpenAPI',openapiAvailable:false},
        ]}});
      }
      if (url.pathname.endsWith('get-zones')) {
        assert.equal(options.method,'GET');
        assert.equal(options.body,undefined);
        assert.ok(['regionID=east','regionID=south'].includes(url.search.slice(1)));
        return Response.json({statusCode:'800',returnObj:{zoneList:url.searchParams.get('regionID')==='east'
          ? [] : [{name:'cn-south2-az1',azDisplayName:'可用区 1'}],
        }});
      }
      assert.equal(url.pathname,'/v4/ecs/flavor/list');
      assert.equal(options.method,'POST');
      assert.deepEqual(JSON.parse(options.body),{regionID:'south',azName:'cn-south2-az1'});
      return Response.json({statusCode:800,returnObj:{flavorList:[
        {flavorName:'p8a.6xlarge.4',flavorCPU:24,flavorRAM:96,available:false},
        {flavorName:'c7.large.2',flavorCPU:2,flavorRAM:4,available:true},
      ]}});
    };
    const get = async path=>{
      const res = await request('/api/catalog/'+path,'GET',null,admin);
      assert.equal(res.status,200);
      return (await res.json()).items;
    };
    const pools = await get('regions');
    assert.deepEqual(pools.map(row=>row.id).sort(),['east','south']);
    assert.deepEqual(await get('zones?regionId=east'),[{id:'default',name:'默认可用区'}]);
    assert.deepEqual(await get('zones?regionId=south'),[{id:'cn-south2-az1',name:'可用区 1'}]);
    const items = await get('flavors?regionId=south&zone=cn-south2-az1');
    const target = items.find(row=>row.name==='p8a.6xlarge.4');
    assert.deepEqual(target,{id:'p8a.6xlarge.4',name:'p8a.6xlarge.4',cpu:24,ram:96,gpuLabel:'NVIDIA A100 × 1',available:false});
    const region = pools.find(row=>row.id==='south');
    const saved = await request('/api/monitors','POST',{
      flavor:target.id,region:region.name,regionId:region.id,zone:'cn-south2-az1',cpu:target.cpu,ram:target.ram,
    },admin);
    assert.equal(saved.status,201);
    assert.equal(fetches.length,4);
  } finally {
    globalThis.fetch = nativeFetch;
    db.close();
  }
});

test('an eleven-character Cloudflare administrator password works after rotation',async ()=>{
  const {db,env,request,login} = await setup();
  try {
    const original = await login('admin',adminPassword);
    env.ADMIN_PASSWORD = 'fixture11!x';
    assert.equal(env.ADMIN_PASSWORD.length,11);
    assert.equal((await request('/api/dashboard','GET',null,original)).status,401);
    assert.equal((await request('/api/session','POST',{username:'admin',password:adminPassword})).status,401);
    const rotated = await login('admin',env.ADMIN_PASSWORD);
    assert.equal((await request('/api/dashboard','GET',null,rotated)).status,200);
  } finally { db.close(); }
});

test('catalog requests reject redirects without replaying the signed request',async ()=>{
  const {db,env,request,login} = await setup();
  const nativeFetch = globalThis.fetch;
  let requests = 0;
  try {
    const admin = await login('admin',adminPassword);
    env.CTYUN_AK = 'fixture-ak';
    env.CTYUN_SK = 'fixture-sk';
    globalThis.fetch = async (url,options)=>{
      requests++;
      assert.equal(new URL(url).hostname,'ctecs-global.ctapi.ctyun.cn');
      assert.equal(options.redirect,'manual');
      return new Response(null,{status:302,headers:{Location:'https://redirect.example/'}});
    };
    const response = await request('/api/catalog/regions','GET',null,admin);
    assert.equal(response.status,502);
    assert.match((await response.json()).error,/HTTP 302/);
    assert.equal(requests,1);
  } finally {
    globalThis.fetch = nativeFetch;
    db.close();
  }
});

test('team accounts accept ten-character passwords and enforce an eight-character minimum',async ()=>{
  const {db,request,login} = await setup();
  try {
    const admin = await login('admin',adminPassword);
    const username = 'colleague';
    assert.equal((await request('/api/accounts','POST',{username,password:'test123'},admin)).status,400);
    const initialPassword = 'fixture10!';
    assert.equal((await request('/api/accounts','POST',{username,password:initialPassword},admin)).status,201);
    const viewer = await login(username,initialPassword);
    assert.equal((await request('/api/dashboard','GET',null,viewer)).status,200);
    const resetPassword = 'test123!';
    assert.equal((await request('/api/accounts','PATCH',{username,password:resetPassword},admin)).status,200);
    assert.equal((await request('/api/dashboard','GET',null,viewer)).status,401);
    await login(username,resetPassword);
  } finally { db.close(); }
});

test('shared monitors expire per person, mention only active IDs and archive only after delivery',async ()=>{
  const {db,env,request,login} = await setup();
  const originalFetch = globalThis.fetch;
  const messages = [];
  let available = false;
  let accepted = false;
  let queries = 0;
  env.CTYUN_AK = 'fixture-ak';
  env.CTYUN_SK = 'fixture-sk';
  env.WECOM_WEBHOOK_URL = 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=00000000-0000-4000-8000-000000000000';
  globalThis.fetch = async (url,options)=>{
    if (url===env.WECOM_WEBHOOK_URL) {
      messages.push(JSON.parse(options.body).text);
      return Response.json({errcode:accepted?0:45009});
    }
    queries++;
    return Response.json({statusCode:800,returnObj:{flavorList:[{flavorName:'a.1',available}]}});
  };
  try {
    const admin = await login('admin',adminPassword);
    const people = [{name:'同事甲',userId:'alpha'},{name:'同事乙',userId:'beta',expiresAt:Date.now()-1000}];
    const item = {flavor:'a.1',regionId:'east',region:'华东',notifyRestock:true,policy:'once',subscribers:people};
    const {id} = await (await request('/api/monitors','POST',item,admin)).json();
    const dashboard = async ()=> (await (await request('/api/dashboard','GET',null,admin)).json()).monitors[0];
    assert.equal((await dashboard()).requester,'同事甲');
    const now=Date.now();
    await worker.scheduled({scheduledTime:now},env);
    available=true;
    await worker.scheduled({scheduledTime:now+300000},env);
    assert.equal(queries,2);
    assert.deepEqual(messages[0].mentioned_list,['alpha']);
    assert.doesNotMatch(messages[0].content,/同事乙/);
    assert.equal((await dashboard()).archived,false);
    db.prepare('UPDATE wecom_outbox SET nextAttemptAt=0').run();
    accepted=true;
    await worker.scheduled({scheduledTime:now+360000},env);
    assert.equal((await dashboard()).archived,true);
    assert.equal(messages.length,2);
    const report = await (await request('/api/operations','GET',null,admin)).json();
    assert.equal(report.alerts[0].attempts,2);
    assert.equal(report.alerts[0].outcome,'sent');
    assert.equal(report.health.checks,2);
    const history = await (await request('/api/history?days=30','GET',null,admin)).json();
    assert.equal(history.history.length,2);
    assert.equal((await request(`/api/monitors/${id}`,'PATCH',{enabled:true},admin)).status,200);
    assert.equal((await dashboard()).enabled,true);
    const past = people.slice(1);
    await request(`/api/monitors/${id}`,'PATCH',{...item,subscribers:past},admin);
    assert.equal((await dashboard()).archived,true);
    await worker.scheduled({scheduledTime:now+900000},env);
    assert.equal(queries,2);
    assert.equal((await request(`/api/monitors/${id}`,'PATCH',{enabled:true},admin)).status,409);
  } finally {
    globalThis.fetch = originalFetch;
    db.close();
  }
});

test('atomic batch creation, private member IDs, viewer deletion, and short intervals',async ()=>{
  const {db,request,login} = await setup();
  try {
    const admin = await login('admin',adminPassword);
    const input = {items:['a.1','b.2'].map(flavor=>({regionId:'south',region:'华南',flavor})),subscribers:[{name:'同事甲',userId:'private-member'}]};
    const created = await request('/api/monitors','POST',input,admin);
    assert.equal(created.status,201);
    assert.equal((await created.json()).count,2);
    input.items[0].flavor = 'new.1';
    assert.equal((await request('/api/monitors','POST',input,admin)).status,409);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM monitors').get().n,2);
    for (const minutes of [1,3,5,10,15,30]) assert.equal((await request('/api/settings','PUT',{minutes},admin)).status,200);
    await request('/api/accounts','POST',{username:'reader',password:viewerPassword},admin);
    const viewer = await login('reader',viewerPassword);
    assert.doesNotMatch(await (await request('/api/dashboard','GET',null,viewer)).text(),/private-member/);
    assert.equal((await request('/api/operations','GET',null,viewer)).status,403);
    assert.equal((await request('/api/notifications','POST',{action:'test',confirm:true},viewer)).status,403);
    assert.equal((await request('/api/accounts','DELETE',{username:'reader'},viewer)).status,403);
    assert.equal((await request('/api/accounts','DELETE',{username:'admin'},admin)).status,400);
    assert.equal((await request('/api/accounts','DELETE',{username:'reader'},admin)).status,200);
    assert.equal((await request('/api/dashboard','GET',null,viewer)).status,401);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM team_users').get().n,0);
  } finally { db.close(); }
});

test('temporary upstream errors retry without losing last confirmation and cooldown prevents repeat alerts',async ()=>{
  const {db,env,request,login} = await setup();
  const nativeFetch = globalThis.fetch;
  const originalTimeout = globalThis.setTimeout;
  const delays = [];
  const sequence = [false,530,503,true,403,false,true];
  const messages = [];
  env.CTYUN_AK='fixture-ak';
  env.CTYUN_SK='fixture-sk';
  env.WECOM_WEBHOOK_URL='https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=00000000-0000-4000-8000-000000000000';
  globalThis.fetch = async (url,options)=>{
    if (url===env.WECOM_WEBHOOK_URL) {
      messages.push(JSON.parse(options.body).text);
      return Response.json({errcode:0});
    }
    const available=sequence.shift();
    if (typeof available==='number') return new Response('error code: 1016',{status:available});
    return Response.json({statusCode:800,returnObj:{flavorList:[{flavorName:'a.1',available}]}});
  };
  globalThis.setTimeout = (fn,ms)=>{ delays.push(ms); fn(); };
  try {
    const admin=await login('admin',adminPassword);
    const input = {flavor:'a.1',regionId:'east',region:'华东',notifyRestock:true,policy:'cooldown',cooldown:60};
    await request('/api/monitors','POST',input,admin);
    const now=Date.now();
    for (let i=0;i<5;i++) {
      await worker.scheduled({scheduledTime:now+i*300000},env);
      if (i===2) {
        const item=db.prepare('SELECT * FROM monitors').get();
        assert.equal(item.confirmed,'available');
        assert.equal(item.status,'error');
        assert.equal(item.failures,1);
        assert.match(item.detail,/403/);
      }
    }
    assert.deepEqual(delays,[3000,8000]);
    assert.equal(messages.length,1);
    assert.equal(sequence.length,0);
  } finally {
    globalThis.fetch = nativeFetch;
    globalThis.setTimeout = originalTimeout;
    db.close();
  }
});
