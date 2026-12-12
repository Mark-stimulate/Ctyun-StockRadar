const shapes = {
  cloud:'<path d="M7 18a4.6 4.6 0 0 1-.4-9.2 5.5 5.5 0 0 1 10.5 1.1 4.1 4.1 0 0 1-.3 8.1Z"/>',
  layout:'<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M9 9v12"/>',
  server:'<rect x="3" y="4" width="18" height="7" rx="2"/><rect x="3" y="13" width="18" height="7" rx="2"/><path d="M7 7.5h.1M7 16.5h.1M11 7.5h6M11 16.5h6"/>',
  history:'<path d="M3 12a9 9 0 1 1 2.6 6.4M3 6v6h6m3-4v5l3 2"/>',
  settings:'<circle cx="12" cy="12" r="3"/><path d="m10 3-.6 2.4-2 .9-2.2-1.1-2 3.4 1.8 1.7v2.4l-1.8 1.7 2 3.4 2.2-1.1 2 .9.6 2.4h4l.6-2.4 2-.9 2.2 1.1 2-3.4-1.8-1.7v-2.4l1.8-1.7-2-3.4-2.2 1.1-2-.9L14 3z" transform="translate(0 .5)"/>',
  external:'<path d="M13 5h6v6m0-6-9 9m7-1v5a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1h5"/>',
  bell:'<path d="M18 8a6 6 0 0 0-12 0c0 6-2 7-2 9h16c0-2-2-3-2-9m-8 12a2.2 2.2 0 0 0 4 0"/>',
  refresh:'<path d="M20 10a8 8 0 0 0-14-4L4 8m0-5v5h5m-5 6a8 8 0 0 0 14 4l2-2m0 5v-5h-5"/>',
  plus:'<path d="M12 5v14M5 12h14"/>',
  activity:'<path d="M3 12h4l3-7 4 14 3-7h4"/>',
  check:'<circle cx="12" cy="12" r="9"/><path d="m8 12 2.5 2.5L16 9"/>',
  box:'<path d="m12 3 8 4.5v9L12 21l-8-4.5v-9L12 3Zm0 9 8-4.5M12 12 4 7.5M12 12v9M8 5.3l8 4.5"/>',
  clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  search:'<circle cx="10.7" cy="10.7" r="6.25"/><path d="m16 16 4 4"/>',
  chevron:'<path d="m6 9 6 6 6-6"/>',
  dots:'<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
  pin:'<path d="M19 10c0 4.5-7 9.5-7 9.5s-7-5-7-9.5a7 7 0 1 1 14 0Z"/><circle cx="12" cy="10" r="2.3"/>',
  up:'<path d="m5 15 5-5 4 4 5-6m-5 0h5v5"/>',
  down:'<path d="m5 9 5 5 4-4 5 6m-5 0h5v-5"/>',
  close:'<path d="m6 6 12 12M18 6 6 18"/>',
  user:'<circle cx="12" cy="8" r="3"/><path d="M5 20v-2a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v2"/>',
  users:'<circle cx="9" cy="8" r="3"/><path d="M3 20v-2a5 5 0 0 1 5-5h2a5 5 0 0 1 5 5v2m2-15a3 3 0 0 1 0 6m4 9v-2a5 5 0 0 0-3-4.6"/>',
  logout:'<path d="M10 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h4m3-4 4-4-4-4m4 4H8"/>',
  menu:'<path d="M4 6h16M4 12h16M4 18h16"/>',
};
const icon = name => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${shapes[name]}</svg>`;
const e = value => String(value ?? '').replace(/[&<>"']/g, character => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[character]));
const flavorTitle = (code,gpuLabel) => gpuLabel ? `${gpuLabel}（${code}）` : code;
const statuses = {available:'有货', soldout:'售罄', unknown:'待确认', paused:'已暂停', archived:'已归档', error:'查询失败'};
const titles = {overview:'库存概览', monitors:'监控列表', activity:'变动记录', settings:'监控设置', accounts:'团队账号', operations:'通知与健康'};
const main = document.querySelector('#main');
const modal = document.querySelector('#modal');
const sidebar = document.querySelector('#sidebar');
const shell = document.querySelector('#shell');
const loginScreen = document.querySelector('#login-screen');
let mode = 'live';
let user;
let accounts = [];
let operations;
let historyDays = 7;
let historyRows = [];
let pendingSend;
const canEdit = () => user?.role === 'admin';
let page;
let data;
let problem = '';
let filters = {text:'', status:'', region:''};
let toastTimer;
let requestNumber = 0;

for (const item of document.querySelectorAll('[data-icon]')) item.innerHTML = icon(item.dataset.icon);
const formatTime = (value, options) => value ? new Intl.DateTimeFormat('zh-CN', {timeZone:'Asia/Shanghai',hour12:false,...options}).format(new Date(value)) : '—';
const time = value => formatTime(value,{hour:'2-digit',minute:'2-digit',second:'2-digit'});
const date = value => formatTime(value,{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'});
const shownStatus = item => item.archived ? 'archived' : item.enabled ? item.status : 'paused';
const btn = (label, symbol, action, type = '') => `<button type="button" class="btn ${type}" data-act="${action}">${symbol ? icon(symbol) : ''}${label}</button>`;
const link = (text, href) => `<a class="link-button" href="${href}">${text}</a>`;

async function api(path, method = 'GET', body) {
  const response = await fetch(`/api/${path}`, {
    method, cache:'no-store', headers:{'Content-Type':'application/json'}, body:body === undefined ? undefined : JSON.stringify(body),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401 && path !== 'session' && user) {
      showLogin('登录已过期，请重新登录。');
    }
    throw new Error(payload.error || '请求失败，请稍后重试。');
  }
  return payload;
}

async function load(quiet = false) {
  const current = ++requestNumber;
  try {
    const [result,team,report,history] = await Promise.all([
      api(`dashboard?mode=${mode}`),
      page === 'accounts' && canEdit() ? api('accounts') : null,
      page==='operations' && canEdit() ? api('operations') : null,
      page==='activity' ? api(`history?mode=${mode}&days=${historyDays}`) : null,
    ]);
    if (current !== requestNumber) return;
    data = result;
    if (team) accounts = team.accounts;
    if (report) operations = report;
    if (history) historyRows = history.history;
    problem = '';
    render(quiet);
  } catch (error) {
    if (current !== requestNumber) return;
    problem = error.message;
    if (!quiet) render();
  }
}

function heading(title, lead, actions = '') {
  return `<section class="page-heading"><div><h1>${title}</h1><p class="lead">${lead}</p></div>${actions ? `<div class="actions">${actions}</div>` : ''}</section>`;
}
function hero() {
  const demo = mode === 'demo';
  const connected = data.connected;
  const title = demo ? '当前为演示环境' : connected ? '天翼云数据源已配置' : canEdit() ? '连接天翼云数据源' : '等待数据源接入';
  const description = demo ? '下方为示例库存与变动记录。连接天翼云后即可跟踪实际可售状态。' : connected ? '查询结果来自天翼云。所有时间均为北京时间。' : canEdit() ? '在监控设置中连接只读 API 凭据，然后添加需要跟踪的规格。' : '管理员连接天翼云后，此处会显示实时库存。';
  return `<section class="hero"><div class="hero-content"><div class="hero-icon">${icon(demo ? 'activity' : 'cloud')}</div><div><strong>${title}</strong><p>${description}</p></div></div>${canEdit() ? btn(connected && !demo ? '监控设置' : '配置数据源','settings','settings') : ''}</section>`;
}
function stats() {
  const active = data.monitors.filter(item=>item.enabled);
  const value = status => active.filter(item=>item.status === status).length;
  const cards = [
    ['监控规格',data.monitors.length,`${active.length} 个监控已启用`,'server','purple'],
    ['当前有货',value('available'),'启用中的可售规格','check','green'],
    ['当前售罄',value('soldout'),'启用中的缺货规格','box','amber'],
    ['待确认',value('unknown') + value('error'),'尚未检查或查询失败','clock','blue'],
  ];
  return `<section class="stats" aria-label="库存汇总">${cards.map(([label,num,desc,symbol,color])=>`<article class="stat"><div class="stat-head">${label}<span class="stat-icon ${color}">${icon(symbol)}</span></div><strong>${num}</strong><small>${desc}</small></article>`).join('')}</section>`;
}
function select(id,label,options,selected) {
  return `<div class="select-wrap"><select id="${id}" aria-label="${label}"><option value="">${label}</option>${options.map(([key,name])=>`<option value="${e(key)}"${key===selected?' selected':''}>${e(name)}</option>`).join('')}</select><span>${icon('chevron')}</span></div>`;
}
function tablePanel() {
  const regions = [...new Set(data.monitors.map(item=>item.region))].sort();
  return `<section class="panel"><div class="panel-head"><div><h2>规格库存</h2><p>按地域和可用区查看云主机可售状态</p></div>${page === 'overview' ? link('查看全部','#monitors') : ''}</div>
  <div class="filters"><div class="search"><span>${icon('search')}</span><input id="search" type="search" aria-label="搜索规格、地域或需求人" placeholder="搜索规格、地域或需求人" value="${e(filters.text)}"></div>${select('region','全部地域',regions.map(region=>[region,region]),filters.region)}${select('status','全部状态',Object.entries(statuses),filters.status)}</div>
  <div id="table-content">${tableContent()}</div></section>`;
}
function tableContent() {
  const search = filters.text.trim().toLowerCase();
  const items = data.monitors.filter(i => (!i.archived || filters.status==='archived' || page==='monitors') && (!filters.status || filters.status === shownStatus(i))
    && (!filters.region || filters.region === i.region) && [i.gpuLabel,i.flavor,i.region,i.regionId,i.zone,i.requester,...(i.subscribers??[]).map(p=>p.name)].some(value=>value?.toLowerCase().includes(search)));
  const displayed = page === 'overview' ? items.slice(0,6) : items;
  if (!items.length) {
    return `<div class="empty">${data.monitors.length ? '没有符合筛选条件的规格。' : `还没有监控规格。${canEdit() ? `<br>${btn('添加第一个监控','plus','add','primary')}` : ''}`}</div>`;
  }
  return `<div class="table-scroll"><table class="inventory-table"><thead><tr><th>实例规格</th><th>地域 / 可用区</th><th>需求人</th><th>库存状态</th><th class="checked-col">最近检查</th><th>操作</th></tr></thead><tbody>${displayed.map(item=>{
    const status = shownStatus(item);
    const hardware = item.cpu && item.ram ? `${item.cpu} vCPU · ${item.ram} GiB` : '';
    const detail = [item.gpuLabel && item.flavor,hardware].filter(Boolean).join(' · ');
    return `<tr><td><div class="resource"><span class="resource-icon purple">${icon('server')}</span><div><strong>${e(item.gpuLabel || item.flavor)}</strong>${detail ? `<small>${e(detail)}</small>` : ''}</div></div></td><td><div class="location"><strong>${e(item.region)}</strong><small>${e(item.zone || '全部可用区')}</small></div></td><td><span class="requester" title="${e(item.requester)}">${e(item.requester || '—')}</span></td><td><span class="pill ${status}" title="${e(item.detail)}">${statuses[status]}</span>${item.status==='error' && item.enabled && item.confirmed ? `<small class="previous">上次${statuses[item.confirmed]} · ${time(item.lastSuccess)}</small>` : ''}</td><td class="time checked-col" title="${e(date(item.checkedAt))}">${time(item.checkedAt)}</td><td class="row-actions"><button type="button" class="icon-button" data-act="details" data-id="${item.id}" title="查看监控" aria-label="查看 ${e(flavorTitle(item.flavor,item.gpuLabel))} 监控">${icon('dots')}</button></td></tr>`;
  }).join('')}</tbody></table></div><div class="table-footer"><span>显示 ${displayed.length} / ${items.length} 个监控项</span><span>北京时间</span></div>`;
}
function timeline(full) {
  const items = full ? historyRows : data.events.slice(0,5);
  return `<section class="panel"><div class="panel-head"><div><h2>${full?'库存变动':'最近变动'}</h2><p>${full?'有货时长按两次确认的变动时间估算，最多显示 500 条。':'跟踪规格上架与售罄'}</p></div>${full ? select('history-days','选择时间范围',[['7','近 7 天'],['30','近 30 天']],String(historyDays)) : link('全部记录','#activity')}</div>
  ${items.length ? `<ol class="timeline">${items.map(item=>`<li><span class="timeline-icon ${item.status === 'available'?'green':'amber'}">${icon(item.status === 'available'?'up':'down')}</span><div class="timeline-body"><strong>${e(item.gpuLabel || item.flavor)} <span class="event-${item.status}">${item.status === 'available' ? '有货' : '售罄'}</span></strong><p>${e([item.gpuLabel && item.flavor,item.region,item.zone,full && durationLabel(item)].filter(Boolean).join(' · '))}</p></div><time datetime="${new Date(item.at).toISOString()}">${date(item.at)}</time></li>`).join('')}</ol>` : '<div class="empty">暂时没有库存变动记录。</div>'}</section>`;
}
function settings() {
  const enabled = data.connected;
  return `${heading(titles.settings,'管理库存数据源、检查频率和补货通知。')}
    <section class="panel settings-panel"><h2>数据源</h2><p>${mode==='demo'?'当前使用演示数据。实际监控项在实时模式中单独保存。':enabled?'已配置天翼云 API 凭据。查询结果以接口实际响应为准。':'尚未配置天翼云 API 凭据。'}</p>
    <div class="actions">${mode==='demo' ? btn('进入实时监控','cloud','live','primary') : btn('返回演示','layout','demo')}${link('天翼云访问密钥说明','https://www.ctyun.cn/document/11071117/11092506')}</div></section>
    <section class="panel settings-panel"><h2>后台检查</h2><p>关闭页面后，后台也会按检查间隔更新已启用的实时监控项。</p>
    <form id="interval-form" class="interval-form"><label>检查间隔（分钟）<input name="minutes" type="number" min="1" max="1440" step="1" list="interval-options" value="${data.interval}" required></label><datalist id="interval-options">${[1,3,5,10,15,30,60].map(n=>`<option value="${n}"></option>`).join('')}</datalist><button type="submit" class="btn primary">保存间隔</button></form>
    <p>可选 1、3 分钟或 5–1440 分钟内的 5 的倍数。上次后台任务 ${data.lastRun ? date(data.lastRun) : '暂无记录'}（北京时间）。</p></section>
    <section class="panel settings-panel"><h2>天翼云凭据</h2><p>${data.canConfigure ? '填写具有弹性云主机查询权限的天翼云 Access Key 和 Secret Key。凭据加密保存。' : '通过服务端环境变量 <code>CTYUN_AK</code> 和 <code>CTYUN_SK</code> 配置有查询权限的 API 密钥。'}</p><p>监控的是接口报告的可售状态。实际下单还取决于账号资格、配额和结算条件。</p>${data.canConfigure ? `<div class="actions">${btn(data.savedCredentials?'更新 API 凭据':'连接 API 凭据','settings','credentials','primary')}${data.savedCredentials ? btn('移除凭据','','remove-credentials','danger') : ''}</div>` : ''}</section>
    <section class="panel settings-panel"><h2>企业微信补货通知</h2><p>${data.wecomConfigured ? '已配置群消息推送。在实时模式添加或编辑监控时，可为该规格开启企微通知。' : '在 Cloudflare Worker 中添加 <code>WECOM_WEBHOOK_URL</code> 密钥，即可配置群消息推送。'}</p></section>`;
}
function accountPanel() {
  const rows = accounts.map(account=>`<tr><td><strong>${e(account.username)}</strong></td><td class="role-col">查看者</td><td><span class="pill ${account.enabled ? 'available' : 'paused'}">${account.enabled?'已启用':'已停用'}</span></td><td class="time checked-col">${date(account.createdAt)}</td><td><div class="account-actions" data-account="${e(account.username)}">${btn('重置密码','','account-reset')}${btn(account.enabled?'停用':'启用','','account-toggle')}${btn('删除','','account-delete','danger')}</div></td></tr>`);
  return `${heading(titles.accounts,'创建同事的独立登录账号，所有账号查看同一份实时库存。',btn('添加同事','plus','account-add','primary'))}
    <section class="panel"><div class="panel-head"><div><h2>同事账号</h2><p>同事可以查看库存与变动记录，管理员负责监控和账号维护。</p></div></div>
    ${rows.length ? `<div class="table-scroll"><table class="accounts-table"><thead><tr><th>账号</th><th class="role-col">权限</th><th>状态</th><th class="checked-col">创建时间</th><th>操作</th></tr></thead><tbody>${rows.join('')}</tbody></table></div>` : '<div class="empty">还没有同事账号。</div>'}</section>`;
}
function accountForm(username = '') {
  const title = username ? '重置同事密码' : '添加同事账号';
  dialog(title,`<form id="account-form" data-account="${e(username)}"><div class="dialog-body"><div class="form-grid">
    <label class="wide">账号<input name="username" autocomplete="off" minlength="3" maxlength="32" value="${e(username)}" spellcheck="false" ${username?'readonly':''} required></label>
    <div class="wide"><label>密码<input type="password" name="password" autocomplete="new-password" aria-describedby="account-password-hint" minlength="8" maxlength="128" required></label><small id="account-password-hint" class="field-hint">密码须为 8–128 个字符。</small></div>
    </div><p id="account-error" class="error-text" role="alert" hidden></p></div><div class="dialog-footer">${btn('取消','','close')}<button class="btn primary" type="submit">保存账号</button></div></form>`,'');
}
function passwordForm() {
  dialog('修改密码',`<form id="password-form"><div class="dialog-body"><div class="form-grid">
    <label class="wide">当前密码<input name="currentPassword" type="password" autocomplete="current-password" minlength="8" maxlength="128" required></label>
    <label class="wide">新密码<input name="password" type="password" autocomplete="new-password" minlength="8" maxlength="128" required></label>
    </div><p id="password-error" class="error-text" role="alert" hidden></p></div><div class="dialog-footer">${btn('取消','','close')}<button class="btn primary" type="submit">修改密码</button></div></form>`,'');
}
function showLogin(message = '') {
  requestNumber++;
  data = undefined;
  user = undefined;
  accounts = [];
  operations = null;
  historyRows = [];
  if (modal.open) modal.close();
  shell.hidden = true;
  sidebar.hidden = true;
  loginScreen.hidden = false;
  const error = document.querySelector('#login-error');
  error.textContent = message;
  error.hidden = !message;
}
function showDashboard(account) {
  user = account;
  mode = canEdit() && localStorage.getItem('ctyun-mode') === 'demo' ? 'demo' : 'live';
  shell.hidden = false;
  sidebar.hidden = false;
  loginScreen.hidden = true;
  document.querySelector('#profile-name').textContent = user.username + (canEdit() ? ' · 管理员' : ' · 查看者');
  document.querySelector('#source').disabled = !canEdit();
  sidebar.querySelector('nav[aria-label="系统导航"]').hidden = !canEdit();
  sidebar.querySelector('.secondary-label').hidden = !canEdit();
  route();
  if (!['accounts','operations','activity'].includes(page)) load();
}
function render(quiet = false) {
  if (!user) return;
  document.querySelector('#source-label').textContent = mode === 'demo' ? '演示数据' : '实时模式';
  document.querySelector('#source').classList.toggle('live',mode==='live' && Boolean(data?.connected));
  document.querySelector('#breadcrumb').textContent = titles[page];
  for (const nav of sidebar.querySelectorAll('[data-page]')) {
    if (nav.dataset.page === page) nav.setAttribute('aria-current','page');
    else nav.removeAttribute('aria-current');
  }
  if (quiet && (modal.open || main.contains(document.activeElement))) return;
  if (!data || problem) {
    main.innerHTML = heading(titles[page],problem || '正在加载监控面板…',problem ? btn('重新加载','refresh','reload') : '');
    return;
  }
  const controls = canEdit() ? btn('立即检查','refresh','check') + btn('添加监控','plus','add','primary') : '';
  const failures = data.monitors.filter(item=>item.enabled && item.failures>=3);
  const warning = canEdit() && failures.length ? `<div class="ops-warning" role="alert">${failures.length} 项监控已连续 3 轮以上未确认库存。${link('查看诊断','#operations')}</div>` : '';
  if (page === 'overview') main.innerHTML = heading(titles[page],'跟踪天翼云弹性云主机规格，随时掌握可售状态。',controls) + warning + hero() + stats() + `<div class="content-grid">${tablePanel()}${timeline(false)}</div>`;
  if (page === 'monitors') main.innerHTML = heading(titles[page],'添加、暂停或编辑你关心的云主机规格。',controls) + warning + tablePanel();
  if (page === 'operations') main.innerHTML = operationsPanel();
  if (page === 'activity') main.innerHTML = heading(titles[page],'查看监控规格的有货和售罄变化。') + timeline(true);
  if (page === 'settings') main.innerHTML = settings();
  if (page === 'accounts') main.innerHTML = accountPanel();
}
function route() {
  const hash = location.hash.slice(1);
  page = Object.hasOwn(titles,hash) && (canEdit() || !['accounts','settings','operations'].includes(hash)) ? hash : 'overview';
  sidebar.classList.remove('open');
  filters = {text:'', status:'', region:''};
  render();
  if (['accounts','operations','activity'].includes(page)) load();
}
function toast(message) {
  const target = document.querySelector('#toast');
  target.textContent = message;
  target.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(()=>target.hidden=true,4200);
}
function dialog(title, body, footer) {
  document.querySelector('#modal-content').innerHTML = `<div class="dialog-head"><h2 id="dialog-title">${title}</h2><button type="button" class="icon-button" data-act="close" aria-label="关闭">${icon('close')}</button></div>${body}${footer}`;
  if (!modal.open) modal.showModal();
}
function catalogSelect(label,name,placeholder,required = false) {
  return `<label>${label}<span class="select-wrap catalog-select"><select name="${name}" ${required?'required':''} disabled><option value="">${placeholder}</option></select><span>${icon('chevron')}</span></span></label>`;
}

const policies = {once:'一次性提醒',continuous:'持续提醒',cooldown:'冷却提醒'};
const localDay = at => new Date(at+8*3600000).toISOString().slice(0,10);

function personValues(row) {
  const day = row.querySelector('.expiry-date').value;
  const expiresAt = day ? Date.parse(day+'T00:00:00+08:00')+86400000 : null;
  return {name:row.querySelector('.person-name').value.trim(),userId:row.querySelector('.member-id').value.trim(),expiresAt};
}

function setupSubscriptions(editor,item) {
  const list = editor.querySelector('#people');
  const add = editor.querySelector('#add-person');
  if (item.id) editor.dataset.revision = item.revision;
  if (item.archived) {
    editor.dataset.restore = 'yes';
    editor.querySelector('[type=submit]').textContent = '保存并恢复';
  }
  function addPerson(person={}) {
    const row = document.createElement('div');
    row.className = 'person';
    row.innerHTML = `<input class="person-name" placeholder="同事姓名" aria-label="需求人姓名" maxlength="40" value="${e(person.name)}">
      <input class="member-id" aria-label="企微成员 ID" placeholder="成员 ID（可选）" maxlength="64" pattern="[A-Za-z0-9_.\\-]+" value="${e(person.userId)}">
      <select class="expiry" aria-label="监控有效期"><option value="">长期</option>${[7,15,30].map(n=>`<option value="${n}">${n} 天</option>`).join('')}<option value="custom">截止日期</option></select>
      <button type="button" class="icon-button" aria-label="移除需求人">${icon('close')}</button>
      <input class="expiry-date" aria-label="有效期至当日结束" type="date" hidden>`;
    const expiry = row.querySelector('.expiry');
    const day = row.querySelector('.expiry-date');
    if (person.expiresAt) {
      expiry.value = 'custom';
      day.value = localDay(person.expiresAt-1);
      day.hidden = false;
      day.required = true;
    }
    expiry.onchange = ()=>{
      day.hidden = !expiry.value;
      day.required = !day.hidden;
      day.value = Number(expiry.value) ? localDay(Date.now()+(Number(expiry.value)-1)*86400000) : '';
    };
    day.onchange = ()=>{ expiry.value = 'custom'; };
    row.querySelector('button').onclick = ()=>{
      row.remove();
      add.disabled = false;
    };
    list.append(row);
    add.disabled = list.children.length>=12;
  }
  if (item.subscribers?.length) item.subscribers.forEach(addPerson);
  else addPerson({name:item.requester??''});
  add.onclick = ()=>addPerson();
  const {notifyRestock,policy,cooldown} = editor.elements;
  if (notifyRestock) {
    const update = ()=>{
      editor.querySelector('#policies').hidden = !notifyRestock.checked;
      cooldown.disabled = !notifyRestock.checked || policy.value!=='cooldown';
      editor.querySelector('#cooldown-field').hidden = cooldown.disabled;
      editor.querySelector('#policy-hint').textContent = notifyRestock.checked ? {
        once:'企微确认接收后，整条监控自动归档。',
        continuous:'每次从售罄恢复有货时提醒一次。',
        cooldown:'冷却期内再次补货会跳过提醒。',
      }[policy.value] : '';
    };
    policy.onchange = notifyRestock.onchange = update;
    update();
  }
  const batchAdd = editor.querySelector('#batch-add');
  if (!batchAdd) return;
  const batch = editor.batch = [];
  const {regionId,zone,flavor,region,cpu,ram} = editor.elements;
  const submit = editor.querySelector('[type=submit]');
  function drawBatch() {
    editor.querySelector('#batch-items').replaceChildren(...batch.map((entry,index)=>{
      const li = document.createElement('li');
      li.textContent = [entry.region,entry.zone||'全部可用区',entry.flavor].join(' · ');
      const remove = document.createElement('button');
      remove.className = 'link-button';
      remove.type = 'button';
      remove.textContent = '移除';
      remove.onclick = ()=>{ batch.splice(index,1); drawBatch(); };
      li.append(remove);
      return li;
    }));
    regionId.required = flavor.required = !batch.length;
    submit.textContent = batch.length ? `仅保存批次中的 ${batch.length} 项` : '保存监控';
    submit.disabled = !batch.length && (!regionId.value || !flavor.value);
  }
  batchAdd.onclick = ()=>{
    const error = editor.querySelector('#form-error');
    const entry = {regionId:regionId.value,region:region.value,zone:zone.value,flavor:flavor.value,cpu:cpu.value,ram:ram.value};
    if (!entry.regionId || !entry.flavor || batch.length>=40 || batch.some(x=>x.regionId===entry.regionId && x.zone===entry.zone && x.flavor===entry.flavor)) {
      error.textContent = '请选好资源池和规格，每批最多 40 项，不能重复。';
      error.hidden = false;
      return;
    }
    error.hidden = true;
    batch.push(entry);
    drawBatch();
  };
}

function form(item = {}) {
  dialog(item.id ? '编辑监控' : '添加监控',
    `<form id="monitor-form" data-id="${item.id || ''}"><div class="dialog-body">
    ${mode === 'demo' ? '<p>此监控保存在演示模式。</p>' : ''}
    <div class="form-grid catalog-grid">
      ${catalogSelect('资源池','regionId','正在加载资源池…',true)}
      ${catalogSelect('可用区','zone','请先选择资源池')}
      <div class="catalog-notice wide" id="pool-notice" hidden><p class="error-text" role="status"></p>
        ${btn('重试','','catalog-retry')}${btn('连接天翼云','','catalog-settings')}</div>
      <label class="wide">搜索实例规格<input type="search" id="flavor-search" placeholder="例如 A100 或 p8a.6xlarge.4" autocomplete="off" maxlength="100" disabled></label>
      <div class="wide">${catalogSelect('实例规格','flavor','请先选择资源池',true)}</div>
      <p class="catalog-meta wide" id="flavor-meta" aria-live="polite" hidden></p>
      <div class="catalog-notice wide" id="flavor-notice" hidden><p class="error-text" role="status"></p>${btn('重试','','catalog-retry')}</div>
      ${item.id ? '' : `<div class="wide batch-tools"><button type="button" class="link-button" id="batch-add">＋ 将当前规格加入批次</button><ul id="batch-items"></ul></div>`}
      <div class="wide">
        <div class="people-title"><strong>需求人（可选）</strong><button type="button" class="link-button" id="add-person">＋ 添加需求人</button></div>
        <div id="people"></div>
        <small class="field-hint">只填写同事姓名。填写企微成员 ID 后，正式补货通知会 @ 对应同事。有效期按北京时间计算。</small>
      </div>
      ${mode === 'live' && data.wecomConfigured ? `<div class="wide notify-field">
        <label class="notify-option"><input type="checkbox" name="notifyRestock" aria-describedby="notify-help" ${item.notifyRestock?'checked':''}>恢复有货时发送企微通知</label>
        <small id="notify-help" class="field-hint">库存从售罄变为有货时，向已配置的企业微信群推送。</small>
        <div id="policies" class="policy-fields">
          <label>提醒方式<select name="policy">${Object.entries(policies).map(([key,label])=>`<option value="${key}" ${(item.policy??'once')===key?'selected':''}>${label}</option>`).join('')}</select></label>
          <label id="cooldown-field">冷却时间（分钟）<input name="cooldown" type="number" min="1" max="43200" value="${item.cooldown??60}" required></label>
        </div>
        <small class="field-hint" id="policy-hint"></small></div>` : ''}
      <input type="hidden" name="region"><input type="hidden" name="cpu"><input type="hidden" name="ram">
    </div><p id="form-error" class="error-text" role="alert" hidden></p></div>
    <div class="dialog-footer">${btn('取消','','close')}<button type="submit" class="btn primary" disabled>保存监控</button></div></form>`,'');
  const editor = document.querySelector('#monitor-form');
  setupCatalogPicker(editor,item,mode);
  setupSubscriptions(editor,item);
}

function setupCatalogPicker(formElement,item,pickerMode) {
  const {regionId,zone,flavor,region,cpu,ram} = formElement.elements;
  const search = formElement.querySelector('#flavor-search');
  const meta = formElement.querySelector('#flavor-meta');
  const save = formElement.querySelector('[type="submit"]');
  const notices = ['pool-notice','flavor-notice'].map(id=>formElement.querySelector('#'+id));
  const current = () => formElement.isConnected && modal.open;
  const endpoint = (kind,params = {}) => api('catalog/'+kind+'?'+new URLSearchParams({mode:pickerMode,...params}));
  let flavors = [];
  let phase = 0;
  const setOptions = (field,items,placeholder,selected) => {
    field.replaceChildren(...(placeholder === null ? [] : [new Option(placeholder,'')]),...items.map(row=>new Option(row.name,row.id)));
    field.value = items.some(row=>row.id === selected) ? selected : '';
    field.disabled = !items.length;
  };
  function notice(index,message = '',retry,connect = false) {
    const box = notices[index];
    box.hidden = !message;
    box.querySelector('p').textContent = message;
    const retryButton = box.querySelector('[data-act="catalog-retry"]');
    retryButton.hidden = !retry;
    retryButton.onclick = retry ?? null;
    const settings = box.querySelector('[data-act="catalog-settings"]');
    if (settings) settings.hidden = !connect;
  }
  const status = value => value === true ? '有货' : value === false ? '售罄' : '';
  function updateSelectedFlavor() {
    const chosen = flavors.find(row=>row.id === flavor.value);
    const original = flavor.value === item.flavor && regionId.value === item.regionId && zone.value === (item.zone || '');
    cpu.value = chosen?.cpu ?? (original ? (item.cpu ?? '') : '');
    ram.value = chosen?.ram ?? (original ? (item.ram ?? '') : '');
    meta.hidden = !flavor.value;
    meta.textContent = chosen ? (cpu.value && ram.value ? `${cpu.value} vCPU · ${ram.value} GiB 内存` : '') : '选用此编码后，云栈会按所选范围查询库存。';
    if (!meta.textContent) meta.hidden = true;
    save.disabled = !formElement.batch?.length && (!regionId.value || !flavor.value);
  }
  function showFlavors(selected = flavor.value) {
    const term = search.value.trim();
    const lower = term.toLowerCase();
    const items = flavors.filter(row=>[row.name,row.gpuLabel].some(value=>value?.toLowerCase().includes(lower))).map(row=>({
      id:row.id,name:[flavorTitle(row.name,row.gpuLabel),status(row.available)].filter(Boolean).join(' · '),
    }));
    const code = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,99}$/;
    if (term.includes('.') && code.test(term) && !items.some(row=>row.id.toLowerCase() === lower)) {
      items.push({id:term,name:`使用规格编码 ${term}`});
    }
    if (selected && !term && !items.some(row=>row.id === selected)) {
      items.unshift({id:selected,name:`${flavorTitle(selected,item.gpuLabel)} · 当前监控`});
    }
    setOptions(flavor,items,items.length ? '选择实例规格' : '没有匹配项，可输入完整规格编码',selected);
    if (items.length) flavor.disabled = false;
    updateSelectedFlavor();
  }
  async function loadFlavors(preferred = '') {
    const version = ++phase;
    flavors = [];
    setOptions(flavor,[],'正在加载实例规格…');
    search.disabled = true;
    notice(1);
    updateSelectedFlavor();
    try {
      const result = await endpoint('flavors',{regionId:regionId.value,zone:zone.value});
      if (!current() || version !== phase) return;
      flavors = result.items;
    } catch (error) {
      if (!current() || version !== phase) return;
      notice(1,error.message,()=>loadFlavors(preferred));
    }
    if (!current() || version !== phase) return;
    search.disabled = false;
    showFlavors(preferred);
  }
  async function loadZones(keepOriginal) {
    const version = ++phase;
    const originalZone = keepOriginal ? (item.zone || '') : '';
    const originalFlavor = keepOriginal ? item.flavor : '';
    region.value = regionId.selectedOptions[0]?.dataset.regionName || '';
    search.value = '';
    search.disabled = true;
    setOptions(zone,[],'正在加载可用区…');
    setOptions(flavor,[],'请先选择可用区');
    notice(0);
    notice(1);
    updateSelectedFlavor();
    if (!regionId.value) {
      setOptions(zone,[],'请先选择资源池');
      setOptions(flavor,[],'请先选择资源池');
      return;
    }
    try {
      const {items} = await endpoint('zones',{regionId:regionId.value});
      if (!current() || version !== phase) return;
      if (items.length === 1 && items[0].id === 'default' && !keepOriginal) {
        setOptions(zone,items,null,'default');
      } else {
        if (originalZone && !items.some(row=>row.id === originalZone)) items.unshift({id:originalZone,name:`${originalZone}（当前监控）`});
        setOptions(zone,items,'全部可用区',originalZone);
      }
    } catch (error) {
      if (!current() || version !== phase) return;
      setOptions(zone,originalZone ? [{id:originalZone,name:`${originalZone}（当前监控）`}] : [],'全部可用区',originalZone);
      notice(0,error.message,()=>loadZones(keepOriginal));
    }
    await loadFlavors(originalFlavor);
  }
  async function loadPools() {
    const version = ++phase;
    notice(0);
    setOptions(regionId,[],'正在加载资源池…');
    let options = [];
    try {
      const response = await endpoint('regions');
      if (!current() || version !== phase) return;
      options = response.items;
    } catch (error) {
      if (!current() || version !== phase) return;
      notice(0,error.message,loadPools,pickerMode === 'live' && !data?.connected);
    }
    if (item.regionId && !options.some(row=>row.id === item.regionId)) {
      options.unshift({id:item.regionId,name:item.region,parent:''});
    }
    setOptions(regionId,options.map(row=>({
      id:row.id,name:row.parent && !row.name.includes(row.parent) ? `${row.name} · ${row.parent}` : row.name,
    })),'选择资源池',item.regionId);
    const names = new Map(options.map(row=>[row.id,row.name]));
    for (const option of regionId.options) option.dataset.regionName = names.get(option.value) || '';
    if (regionId.value) await loadZones(true);
    else if (!options.length && notices[0].hidden) notice(0,'天翼云当前未返回可查询的资源池。',loadPools);
  }
  regionId.addEventListener('change',()=>loadZones(false));
  zone.addEventListener('change',()=>{
    search.value = '';
    return loadFlavors();
  });
  search.addEventListener('input',()=>showFlavors());
  flavor.addEventListener('change',updateSelectedFlavor);
  loadPools();
}
function details(item) {
  const status = shownStatus(item);
  const info = [flavorTitle(item.flavor,item.gpuLabel),item.region,item.zone].filter(Boolean).join(' · ');
  const notify = canEdit() && mode==='live' && data.wecomConfigured;
  const people = item.subscribers?.map(p=>`<li>${e(p.name)} · ${p.expiresAt ? localDay(p.expiresAt-1)+(p.expiresAt<=Date.now()?' 已到期':' 到期') : '长期'}${p.userId?' · 已绑定企微':''}</li>`).join('');
  const body = `<div class="dialog-body">
    <p><strong>${e(info)}</strong></p>
    <p><span class="pill ${status}">${statuses[status]}</span> · 最近检查 ${date(item.checkedAt)}</p>
    ${item.detail?`<p>${e(item.detail)}</p>`:''}
    ${mode==='live'?`<p>上次确认　${date(item.lastSuccess)} ${statuses[item.confirmed]??''}<br>预计下次　${date(item.nextCheck)}</p>`:''}
    ${people ? `<strong>需求人</strong><ul class="detail-people">${people}</ul>` : item.requester ? `<p class="requester-detail">需求人　${e(item.requester)}</p>` : ''}
    ${notify?`<p>企微通知　${item.notifyRestock?policies[item.policy]:'已关闭'}</p>`:''}
    ${notify ? btn('发送模拟通知','','test-notification') : ''}
    </div>`;
  dialog('监控详情',body,`<div class="dialog-footer" data-id="${item.id}">${canEdit() ? btn('删除','','delete','danger') + btn(item.enabled?'暂停':'恢复','','toggle') + btn('编辑','','edit','primary') : btn('关闭','','close')}</div>`);
  const test = modal.querySelector('[data-act="test-notification"]');
  if (test) test.dataset.id=item.id;
}

function durationLabel(item) {
  if (item.status!=='available') return '';
  if (!item.untilAt) return '尚无后续售罄记录';
  const minutes = Math.floor((item.untilAt-item.at)/60000);
  if (minutes<1) return '有货不足 1 分钟';
  return '有货约 '+(minutes>=60 ? `${Math.floor(minutes/60)} 小时 ${minutes%60} 分钟` : `${minutes} 分钟`);
}

function operationsPanel() {
  const headingHtml = heading(titles.operations,'查看实时监控的查询质量和企微发送结果。',btn('刷新','refresh','reload'));
  if (!operations) return headingHtml;
  const {health,log,alerts} = operations;
  const rate = health.checks ? (health.successful*100/health.checks).toFixed(1)+'%' : '—';
  const stats = [['库存确认率',rate],['平均耗时',health.checks?health.latency+' ms':'—'],['自动重试',health.retries??0],['企微配置',data.wecomConfigured?'已配置':'未配置']];
  const failures = log.map(x=>`<li><strong>${e(x.region)} · ${e(x.flavor)}</strong>　${e(x.reason)}<small>${date(x.at)} · 共 ${x.attempts} 次请求</small></li>`).join('');
  const rows = alerts.map(x=>{
    const status = !x.completedAt ? '等待发送' : ({sent:'已接收',cancelled:'已取消',unconfirmed:'结果未确认',unknown_response:'响应异常'}[x.outcome]??'发送失败');
    const retry = x.mode==='live' && x.completedAt && !['sent','cancelled'].includes(x.outcome);
    return `<tr><td>${date(x.lastAttemptAt??x.at)}</td><td>${x.mode==='test'?'模拟 · ':''}${e(x.flavor)}<small>${e(x.region)} ${e(x.zone)}</small></td>
      <td>${e(x.recipients||'—')}</td><td>${status}<small>${e(x.outcome && !['sent','cancelled'].includes(x.outcome) ? x.outcome : '')}</small></td>
      <td>${Math.max(0,x.attempts-1)}</td><td data-alert="${e(x.id)}">${retry ? btn('补发','','resend') : '—'}</td></tr>`;
  }).join('');
  return headingHtml + `<h2 class="report-title">近 24 小时 · ${health.checks} 次库存检查</h2>
    <section class="stats">${stats.map(([label,value])=>`<article class="stat"><div class="stat-head">${label}</div><strong>${value}</strong></article>`).join('')}</section>
    <section class="panel report-panel"><div class="panel-head"><h2>企微通知记录</h2><p>近 30 天 · 最近 100 条</p></div>
    ${rows ? `<div class="table-scroll"><table><thead><tr><th>发送时间</th><th>规格与地域</th><th>需求人</th><th>状态</th><th>重试次数</th><th>操作</th></tr></thead><tbody>${rows}</tbody></table></div>` : '<div class="empty">还没有发送记录。</div>'}</section>
    <section class="panel report-panel"><div class="panel-head"><h2>近期查询异常</h2></div>
    ${failures ? `<ul class="report-log">${failures}</ul>` : '<div class="empty">近 24 小时暂无查询异常。</div>'}</section>`;
}

function credentialsForm() {
  dialog('连接天翼云 API',`<form id="credentials-form"><div class="dialog-body"><p>使用有 ECS 查询权限的 API 密钥。保存后可进入实时模式进行首次检查。</p>
    <div class="form-grid"><label class="wide">Access Key<input type="text" name="accessKey" autocomplete="off" spellcheck="false" maxlength="128" required></label>
    <label class="wide">Secret Key<input type="password" name="secretKey" autocomplete="new-password" maxlength="128" required></label></div>
    <p id="credential-error" class="error-text" role="alert" hidden></p></div><div class="dialog-footer">${btn('取消','','close')}<button class="btn primary" type="submit">加密保存</button></div></form>`,'');
}

document.addEventListener('submit',async event=>{
  const formElement = event.target;
  if (formElement.id === 'interval-form') {
    event.preventDefault();
    const submit = formElement.querySelector('[type="submit"]');
    submit.disabled = true;
    try {
      await api('settings','PUT',{minutes:Number(new FormData(formElement).get('minutes'))});
      await load();
      toast('检查间隔已保存');
    } catch (error) { toast(error.message); }
    finally { submit.disabled = false; }
    return;
  }
  if (['login-form','account-form','password-form'].includes(formElement.id)) {
    event.preventDefault();
    const id = formElement.id.split('-')[0];
    const errorBox = document.querySelector('#'+id+'-error');
    const submit = formElement.querySelector('[type="submit"]');
    submit.disabled = true;
    errorBox.hidden = true;
    try {
      const values = Object.fromEntries(new FormData(formElement));
      if (id === 'login') {
        const response = await api('session','POST',values);
        formElement.reset();
        showDashboard(response.user);
      } else {
        await api(id==='account'?'accounts':'me/password',id==='account'?(formElement.dataset.account?'PATCH':'POST'):'PUT',values);
        formElement.reset();
        modal.close();
        if (id === 'account') await load();
        toast(id==='account' ? '账号已保存' : '密码已修改');
      }
    } catch (error) {
      errorBox.textContent = error.message;
      errorBox.hidden = false;
    } finally { submit.disabled = false; }
    return;
  }
  if (formElement.id === 'credentials-form') {
    event.preventDefault();
    const submit = formElement.querySelector('[type="submit"]');
    const errorBox = formElement.querySelector('#credential-error');
    submit.disabled = true;
    errorBox.hidden = true;
    try {
      await api('credentials','PUT',Object.fromEntries(new FormData(formElement)));
      formElement.reset();
      modal.close();
      await load();
      toast('天翼云 API 凭据已加密保存');
    } catch (error) {
      errorBox.textContent = error.message;
      errorBox.hidden = false;
    } finally { submit.disabled = false; }
    return;
  }
  if (formElement.id !== 'monitor-form') return;
  event.preventDefault();
  const values = Object.fromEntries(new FormData(formElement));
  values.subscribers = [...formElement.querySelectorAll('.person')].map(personValues);
  if (formElement.batch?.length) values.items = formElement.batch;
  if (formElement.dataset.revision) values.revision = Number(formElement.dataset.revision);
  if (formElement.dataset.restore) values.restore = true;
  if (values.cooldown) values.cooldown = Number(values.cooldown);
  const notify = formElement.elements.namedItem('notifyRestock');
  if (notify) values.notifyRestock = notify.checked;
  const submit = formElement.querySelector('button[type="submit"]');
  const errorBox = formElement.querySelector('#form-error');
  submit.disabled = true;
  errorBox.hidden = true;
  try {
    const id = formElement.dataset.id;
    await api(id ? `monitors/${id}?mode=${mode}` : `monitors?mode=${mode}`,id?'PATCH':'POST',values);
    modal.close();
    await load();
    toast('监控已保存');
  } catch (error) {
    errorBox.textContent = error.message;
    errorBox.hidden = false;
  } finally { submit.disabled = false; }
});
document.addEventListener('click',async event=>{
  const button = event.target.closest('[data-act]');
  if (!button) {
    if (sidebar.classList.contains('open') && !event.target.closest('#sidebar,#menu')) sidebar.classList.remove('open');
    return;
  }
  const action = button.dataset.act;
  const id = button.closest('[data-id]')?.dataset.id;
  const item = data?.monitors.find(row=>row.id === id);
  if (action === 'profile') {
    if (canEdit()) dialog('管理员账号','<div class="dialog-body"><p>管理员密码通过 Cloudflare Secret 管理。</p></div>',`<div class="dialog-footer">${btn('关闭','','close')}</div>`);
    else passwordForm();
    return;
  }
  if (action === 'logout') {
    try { await api('session','DELETE'); showLogin(); }
    catch (error) { toast(error.message); }
    return;
  }
  if (action === 'account-add') { accountForm(); return; }
  const account = accounts.find(row=>row.username===button.closest('[data-account]')?.dataset.account);
  if (action==='account-delete' && account) {
    dialog('删除同事账号',`<div class="dialog-body"><p>确认永久删除账号 <strong>${e(account.username)}</strong>？该账号会立即退出，删除后无法恢复。</p></div>`,
      `<div class="dialog-footer" data-account="${e(account.username)}">${btn('取消','','close')}${btn('确认删除','','confirm-account-delete','danger')}</div>`);
    return;
  }
  if (action==='confirm-account-delete' && account) {
    button.disabled = true;
    try {
      await api('accounts','DELETE',{username:account.username});
      modal.close();
      await load();
      toast('同事账号已删除');
    } catch (error) { modal.close(); toast(error.message); }
    finally { button.disabled=false; }
    return;
  }
  if (action==='test-notification' || action==='resend') {
    const test = action==='test-notification';
    const target = test ? item : operations?.alerts.find(a=>a.id===button.closest('[data-alert]')?.dataset.alert);
    if (!target || !canEdit() || mode!=='live') return;
    pendingSend = {action:test?'test':'resend',id:target.id,confirm:true,attempts:target.attempts,nonce:crypto.randomUUID()};
    const description = test ? '将向当前企微群发送一条标有“模拟”的消息，群成员都能看到。' : '将向当前企微群重新发送补货通知。上次结果未确认时，群里可能收到重复消息。';
    dialog(test?'确认发送模拟通知':'确认补发',`<div class="dialog-body"><p>${e(target.region)} · ${e(target.flavor)}</p><p>${description}</p></div>`,
      `<div class="dialog-footer">${btn('取消','','close')}${btn('确认发送到群','','confirm-send','primary')}</div>`);
    return;
  }
  if (action==='confirm-send' && pendingSend) {
    button.disabled=true;
    const payload=pendingSend;
    pendingSend=null;
    try {
      const result=await api('notifications','POST',payload);
      modal.close();
      await load();
      toast(result.outcome==='sent'?'企微已接收':'请在通知与健康中查看发送结果');
    } catch (error) { modal.close(); toast(error.message); }
    finally { button.disabled=false; }
    return;
  }
  if (action === 'account-reset' && account) { accountForm(account.username); return; }
  if (action === 'account-toggle' && account) {
    button.disabled = true;
    try {
      await api('accounts','PATCH',{username:account.username,enabled:!account.enabled});
      await load();
      toast(account.enabled ? '同事账号已停用' : '同事账号已启用');
    } catch (error) { toast(error.message); }
    finally { button.disabled = false; }
    return;
  }
  if (action === 'catalog-settings') { modal.close(); location.hash = 'settings'; return; }
  if (action === 'catalog-retry') return;
  if (action === 'settings') { location.hash = 'settings'; return; }
  if (action === 'reload') { await load(); return; }
  if (action === 'close') { modal.close(); return; }
  if (action === 'credentials') { credentialsForm(); return; }
  if (action === 'remove-credentials') {
    dialog('移除 API 凭据','<div class="dialog-body"><p>移除凭据后，实时检查需要重新连接。监控项和历史记录会保留。</p></div>',`<div class="dialog-footer">${btn('取消','','close')}${btn('确认移除','','confirm-remove-credentials','danger')}</div>`);
    return;
  }
  if (action === 'add') { form(); return; }
  if (action === 'details' && item) { details(item); return; }
  if (action === 'edit' && item) { form(item); return; }
  if (action === 'delete' && item) {
    dialog('删除监控',`<div class="dialog-body"><p>删除 ${e(item.region)} 的 ${e(item.flavor)}？已有库存变动记录将保留。</p></div>`,`<div class="dialog-footer" data-id="${id}">${btn('取消','','details')}${btn('确认删除','','confirm-delete','danger')}</div>`);
    return;
  }
  if (action === 'live' || action === 'demo') {
    mode = action;
    localStorage.setItem('ctyun-mode',mode);
    data = undefined;
    problem = '';
    render();
    await load();
    return;
  }
  button.disabled = true;
  try {
    if (action === 'confirm-remove-credentials') {
      await api('credentials','DELETE');
      modal.close();
      await load();
      toast('API 凭据已移除');
    }
    if (action === 'check') {
      const result = await api(`check?mode=${mode}`,'POST',{});
      await load();
      toast(result.failed ? `已检查 ${result.checked} 项，其中 ${result.failed} 项查询失败` : result.checked ? `已检查 ${result.checked} 个监控项` : '没有已启用的监控项');
    }
    if (action === 'toggle' && item) {
      if (item.archived && item.subscribers?.length && !item.requester) { form(item); return; }
      await api(`monitors/${id}?mode=${mode}`,'PATCH',{enabled:!item.enabled,revision:item.revision});
      modal.close();
      await load();
      toast(item.enabled ? '监控已暂停' : '监控已恢复');
    }
    if (action === 'confirm-delete' && item) {
      await api(`monitors/${id}?mode=${mode}`,'DELETE',{});
      modal.close();
      await load();
      toast('监控已删除');
    }
  } catch (error) { toast(error.message); }
  finally { button.disabled = false; }
});
function filter(event) {
  const key = {search:'text',region:'region',status:'status'}[event.target.id];
  if (!key) return;
  filters[key] = event.target.value;
  document.querySelector('#table-content').innerHTML = tableContent();
}
main.addEventListener('input',event=>{ if (event.target.id === 'search') filter(event); });
main.addEventListener('change',event=>{
  if (event.target.id==='history-days' && event.target.value) {
    historyDays = Number(event.target.value);
    load();
  }
  if (event.target.id === 'region' || event.target.id === 'status') filter(event);
});
document.querySelector('#source').addEventListener('click',()=>location.hash='settings');
document.querySelector('#bell').addEventListener('click',()=>location.hash='activity');
document.querySelector('#menu').addEventListener('click',()=>sidebar.classList.toggle('open'));
window.addEventListener('hashchange',route);
api('session').then(result=>result.user ? showDashboard(result.user) : showLogin()).catch(error=>showLogin(error.message));
setInterval(()=>{if (user && !document.hidden) load(true);},30000);
