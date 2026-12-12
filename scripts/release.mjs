// Cloudflare Builds publishes a prebuilt, single-module Worker through the Versions API.
// Refuse unrelated Git history, unexpected bindings, split traffic and concurrent changes.
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';

const {CLOUDFLARE_ACCOUNT_ID:account,CLOUDFLARE_API_TOKEN:token,STOCK_D1_ID:database,
  WORKERS_CI_BRANCH:branch,WORKERS_CI_COMMIT_SHA:commit} = process.env;
assert(account && token && database,'Cloudflare Builds requires an account, build token and STOCK_D1_ID.');
assert.equal(branch,'main','Only the production branch may publish.');
assert.match(commit??'',/^[a-f0-9]{40}$/);
const git = (...args)=>execFileSync('git',args,{encoding:'utf8'}).trim();
assert.equal(git('rev-parse','HEAD'),commit);
const output = '.cloudflare/output/v1/workers/default/';
const config = JSON.parse(readFileSync(output+'worker.config.json','utf8'));
assert.equal(config.name,'ctyun-stockradar');
assert.equal(config.env.DB.id,database);
assert.equal(config.manifest.mainModule,'index.js');
assert.deepEqual(Object.keys(config.manifest.modules),[]);
assert.deepEqual(Object.keys(config.env).sort(),['ADMIN_PASSWORD','DB','MONITOR_INTERVAL_MINUTES','MONITOR_SECRET_KEY']);
const secrets = ['ADMIN_PASSWORD','MONITOR_SECRET_KEY','WECOM_WEBHOOK_URL'];
const base = `https://api.cloudflare.com/client/v4/accounts/${account}/workers/scripts/${config.name}`;
async function api(path,body) {
  const headers = {Authorization:'Bearer '+token};
  if (body && !(body instanceof FormData)) {
    headers['Content-Type']='application/json';
    body=JSON.stringify(body);
  }
  const response=await fetch(base+path,{method:body?'POST':'GET',body,headers,redirect:'error'});
  const data=await response.json();
  if (!response.ok || !data.success) {
    throw new Error(`Cloudflare ${path} failed (HTTP ${response.status}, codes ${data.errors?.map(e=>e.code)}).`);
  }
  return data.result;
}

function checkBindings(bindings) {
  assert.equal(bindings.length,5,'Unexpected binding count, review the production configuration.');
  assert(bindings.some(b=>b.name==='DB' && b.type==='d1' && b.id===database),'D1 does not match the build.');
  assert(bindings.some(b=>b.name==='MONITOR_INTERVAL_MINUTES' && b.type==='plain_text' && b.text===config.env.MONITOR_INTERVAL_MINUTES.value));
  for (const name of secrets) assert(bindings.some(b=>b.name===name && b.type==='secret_text'),`Missing ${name}`);
}
async function live() {
  const {deployments}=await api('/deployments');
  const [current]=deployments;
  assert.equal(current.versions.length,1);
  assert.equal(current.versions[0].percentage,100);
  return {deployment:current.id,version:current.versions[0].version_id};
}

const before=await live();
const [active,settings,versions]=await Promise.all([api('/versions/'+before.version),api('/settings'),api('/versions')]);
checkBindings(settings.bindings);
checkBindings(active.resources.bindings);
assert.equal(settings.observability?.redact_query_string,true);
const previous=active.annotations?.['workers/tag'];
assert.match(previous??'',/^[a-f0-9]{40}$/,'Review the currently deployed version before publishing.');
if (previous===commit) {
  console.log('This commit is already live.');
  process.exit(0);
}
if (git('rev-parse','--is-shallow-repository')==='true') {
  git('fetch','--quiet','--depth=100','origin','main');
  assert.equal(git('rev-parse','FETCH_HEAD'),commit,'A newer production commit exists.');
}
git('merge-base','--is-ancestor',previous,commit);
let candidateId=versions.items[0].id;
if (candidateId===before.version) {
  const form=new FormData();
  form.set('metadata',JSON.stringify({
    main_module:config.manifest.mainModule,compatibility_date:config.compatibilityDate,
    bindings:[{name:'DB',type:'d1',id:database},
      {name:'MONITOR_INTERVAL_MINUTES',type:'plain_text',text:config.env.MONITOR_INTERVAL_MINUTES.value},
      ...secrets.map(name=>({type:'inherit',name}))],
    annotations:{'workers/tag':commit,'workers/message':'Release main '+commit.slice(0,10)},
  }));
  form.set('index.js',new Blob([readFileSync(output+'bundle/index.js')],{type:'application/javascript+module'}),'index.js');
  candidateId=(await api('/versions',form)).id;
}
const candidate=await api('/versions/'+candidateId);
assert.equal(candidate.annotations?.['workers/tag'],commit,'A different version is awaiting deployment.');
checkBindings(candidate.resources.bindings);
assert.deepEqual(await live(),before,'The production deployment changed during the build.');
await api('/deployments',{strategy:'percentage',versions:[{version_id:candidateId,percentage:100}],
  annotations:{'workers/message':'Release main '+commit.slice(0,10)}});
assert.equal((await live()).version,candidateId);
console.log('Published verified version '+candidateId);
