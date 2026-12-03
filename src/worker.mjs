import {actorFor,changePassword,cleanExpiredSessions,handleAccounts,handleSession} from './auth.mjs';
import {handleMonitorApi,runChecks} from './monitor.mjs';
import {fail} from './http.mjs';
import {serveAsset} from './static.mjs';
import {cleanWeComOutbox,drainWeCom} from './wecom.mjs';

const mutating = method => !['GET','HEAD','OPTIONS'].includes(method);

export default {
  async fetch(request,env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return serveAsset(request,url);
    try {
      const origin = request.headers.get('Origin');
      if (mutating(request.method) && ((origin && origin !== url.origin)
        || request.headers.get('Sec-Fetch-Site') === 'cross-site')) return fail(403,'请从本网站发起请求。');
      const actor = url.pathname === '/api/session' && request.method === 'POST' ? null : await actorFor(request,env);
      if (url.pathname === '/api/session') return handleSession(request,env,actor);
      if (!actor) return fail(401,'请先登录。');
      if (url.pathname === '/api/accounts') return handleAccounts(request,env,actor);
      if (url.pathname === '/api/me/password' && request.method === 'PUT') return changePassword(request,env,actor);
      return handleMonitorApi(request,env,actor);
    } catch (error) {
      console.error({message:'请求处理失败',path:url.pathname,error:error.name});
      return fail(500,'服务暂时不可用。');
    }
  },
  async scheduled(controller,env) {
    try {
      const result = await runChecks(env,{scheduledTime:controller.scheduledTime});
      if (result.failed) console.warn({message:'库存查询失败',checked:result.checked,failed:result.failed});
    } finally {
      await drainWeCom(env);
    }
    if (new Date(controller.scheduledTime).getUTCMinutes() === 0) {
      await Promise.all([cleanExpiredSessions(env),cleanWeComOutbox(env)]);
    }
  },
};
