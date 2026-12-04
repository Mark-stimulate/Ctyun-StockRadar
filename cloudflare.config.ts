import {bindings,defineConfig,triggers} from 'cf/config';

export default defineConfig({
  worker:{
    name:'ctyun-stockradar',
    entrypoint:'./src/worker.mjs',
    compatibilityDate:'2026-12-03',
    workersDev:true,
    previewUrls:false,
    // WeCom authenticates with a query parameter on outbound requests.
    observability:{enabled:true,redactQueryString:true,traces:{enabled:false}},
    env:{
      DB:bindings.d1({name:'ctyun-stockradar',id:process.env.STOCK_D1_ID}),
      MONITOR_INTERVAL_MINUTES:bindings.text('5'),
      WECOM_DASHBOARD_URL:bindings.text('https://ctyunstock.meowchat.cc/'),
      ADMIN_PASSWORD:bindings.secret(),
      MONITOR_SECRET_KEY:bindings.secret(),
    },
    triggers:[triggers.scheduled({schedule:'*/5 * * * *'})],
  },
});
