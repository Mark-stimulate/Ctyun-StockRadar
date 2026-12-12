# 云栈 · 天翼云库存监控

云栈按地域、可用区和实例规格跟踪天翼云 ECS 可售状态。管理员维护监控和天翼云凭据。同事各用自己的账号密码登录，查看同一份库存和变动记录。Cloudflare Cron 在浏览器关闭后继续检查。

## 部署到 Cloudflare

安装 Node.js 24 LTS，在仓库目录运行 `npm ci`。下列命令针对新部署。

```sh
npx cf auth login
npx cf d1 create --name ctyun-stockradar --primary-location-hint apac
export STOCK_D1_ID='<D1 数据库 UUID>'
npx cf d1 migrations apply "$STOCK_D1_ID" --dir migrations
npm run deploy
```

从仍使用需求备注的版本升级时，继续使用原 D1 数据库。先应用 `0006_monitor_requester.sql` 并部署新版，确认新版已接管流量后，再应用 `0007_drop_monitor_note.sql` 删除旧备注列。

在 Cloudflare 控制台打开 **Workers & Pages → ctyun-stockradar → Settings → Variables and Secrets**，添加 Secret。

| 名称 | 用途 |
| --- | --- |
| `ADMIN_PASSWORD` | 管理员登录密码。默认账号为 `admin`，密码长度需为 8–128 个字符。 |
| `MONITOR_SECRET_KEY` | 用于加密界面录入的天翼云 AK/SK。首次部署时生成 32 字节随机值并使用 Base64 编码，例如运行 `openssl rand -base64 32`。保留此值，以便继续读取已保存的密钥。 |
| `WECOM_WEBHOOK_URL` | 可选。企业微信群「消息推送」生成的完整 Webhook URL。 |

也可以直接设置 `CTYUN_AK` 和 `CTYUN_SK` 两个 Secret 作为服务端数据源。监控默认每 5 分钟检查。定时器每分钟运行，管理员可选择 1、3 分钟或 5–1440 分钟内的 5 的倍数。团队最多同时监控 40 项规格。

## 使用

1. 用管理员账号打开 Worker 的 `workers.dev` 地址。
2. 在「监控设置」连接具有 ECS 查询权限的天翼云 API 密钥，再点「添加监控」，选择资源池和可用区，搜索并选择实例规格。可填写同事姓名作为需求人，库存概览和监控列表都会显示。规格售罄时也可加入监控。如果规格列表暂时缺少目标，可以搜索完整规格编码并选择该编码。
3. 在「团队账号」为同事创建独立账号和初始密码，再把访问地址和各自的登录信息发给他们。同事可以修改自己的密码，管理员可以停用、删除账号或重置密码。
4. 配置企业微信 Webhook 后，在需要提醒的实时监控中勾选「恢复有货时发送企微通知」。云栈确认规格从售罄恢复为有货时，会向群里推送规格、资源池、可用区、检查时间和已填写的需求人。

在「添加监控」中，可以逐项将不同资源池和规格加入同一批次。每条监控可添加多位需求人，每人可单独设置截止日和企微成员 ID。到期后停止提醒该同事，全部到期后整条监控归档。在「监控列表」筛选「已归档」可修改有效期并恢复。

新建监控开启企微通知时，默认在首次补货消息被企微接收后归档。持续提醒会跟踪后续补货，冷却提醒会跳过冷却期内的重复补货。已有监控继续使用持续提醒。管理员可在「通知与健康」查看查询异常和发送记录、补发失败消息。监控详情里的模拟通知需要二次确认，会发到已配置的群。

「待确认」表示没有收到该规格的明确可售状态。「查询失败」表示接口调用发生错误。实际下单还取决于账号资格、配额和结算条件。

## 已有生产环境的自动发布

先应用 D1 迁移 `0008_monitor_operations.sql`，将 Cron 设为 `* * * * *`。生产环境的 Workers Builds 使用 Node.js 24，构建命令为 `npm test && npm run assets && npx cf build`，部署命令为 `node scripts/release.mjs`。脚本核对 main 提交与线上版本的 Git 关系、D1 和已有的三个密钥绑定，通过 Versions API 上传并检查后再切换流量。脚本只发布单模块代码，调整绑定或定时器时需同步核对线上配置。

## 验证

```sh
npm ci
npm test
```

集成测试覆盖管理员和同事的权限隔离、共享监控数据、凭据加密、会话失效与密码变更。生产 Worker 使用 D1 持久化。

## 数据来源

- [天翼云地域和可用区](https://www.ctyun.cn/document/10026730/10028695)
- [天翼云 ECS GPU 规格与卡数](https://www.ctyun.cn/document/10026730/10231220)
- [天翼云维护的 ECS 规格接口定义](https://github.com/ctyun-it/terraform-provider-ctyun/blob/16835f5c358a87cb6dcd35d8ccfb6ca330899bc5/internal/core/ctecs/ctecs_list_flavor_v41_api.go)
