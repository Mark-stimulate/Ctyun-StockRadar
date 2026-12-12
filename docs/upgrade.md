# 升级已有的云栈网站

本页供已经在 Cloudflare 运行云栈的维护者使用。第一次搭建时，请按照[首次部署指南](deployment.md)操作。

升级分为两部分。应用代码决定网站提供哪些功能，D1 数据库保存团队账号、监控记录和加密后的天翼云凭据。发布代码不会自动更新数据库结构。

## 确认是否需要升级数据库

1. 在 Cloudflare 控制台打开现有 Worker 的「绑定」，找到名称为 `DB` 的 D1 数据库，记下它的数据库 ID。备份数据库，并确认保留了原来的加密密钥 `MONITOR_SECRET_KEY`。
2. 查看仓库的 [migrations 目录](../migrations)。每个编号对应一次数据库结构更新。对照数据库已执行的迁移记录，确认本次发布需要补哪些更新。若只是更新说明文档，跳过数据库操作。
3. 如果数据库曾由人工执行 SQL，请先核对实际表结构和迁移记录是否一致。重复执行添加或删除字段的语句可能导致错误。

> [!WARNING]
> 旧版曾用自由填写的「备注」记录需求。迁移 `0006` 新增独立的需求人字段，`0007` 会删除旧备注，不会把备注自动转成姓名。如果仍在使用旧备注，请先导出需要保留的内容，并在升级期间暂停旧版读写，避免旧代码继续访问已删除的字段。

在仓库根目录安装依赖、登录 Cloudflare。将下方占位文字替换为原数据库 ID，核对终端列出的待执行项目后再确认。

```sh
npm ci
npm test
npx cf auth login
export STOCK_D1_ID='原数据库ID'
npx cf d1 migrations apply "$STOCK_D1_ID" --dir migrations
```

[迁移 0008](../migrations/0008_monitor_operations.sql) 增加多人需求、归档、提醒方式和查询记录。升级前已有的监控沿用持续提醒。完成必要的迁移后，按现有发布方式更新 Worker，确认定时器为每分钟运行一次（`* * * * *`）。

## 使用 GitHub 自动发布

Cloudflare 的 Workers Builds 可以在 GitHub 的 `main` 分支有新提交时自动运行测试、构建和发布。下面的设置适用于已使用本仓库[发布脚本](../scripts/release.mjs)管理版本的 Worker。

**先核对已有部署。** 这个脚本通过当前线上版本的 Git 提交编号判断能否安全升级。首次手动部署的 Worker 可能没有这个编号，不能直接套用下表。脚本会检查以下条件。

- Worker 名为 `ctyun-stockradar`，当前只有一个版本处理全部请求。该版本的 `workers/tag` 是完整的 Git 提交编号，并且能在待发布版本的提交历史中找到。
- 线上已开启日志查询参数脱敏，避免在日志中记录机器人地址里的密钥。
- 线上正好有五项绑定，包括数据库 `DB`、默认检查间隔 `MONITOR_INTERVAL_MINUTES` 和三个密钥 `ADMIN_PASSWORD`、`MONITOR_SECRET_KEY`、`WECOM_WEBHOOK_URL`。若未使用群机器人或通过其他绑定保存天翼云密钥，请先按自己的部署调整脚本检查和密钥继承逻辑。

在 Cloudflare 控制台中打开对应的 Worker，进入「设置」→「构建」，连接 GitHub 仓库并填写下表。

| 设置 | 值 |
| --- | --- |
| 生产分支 | `main` |
| 根目录 | `/` |
| 构建环境 | 使用 Node.js 24，将构建变量 `STOCK_D1_ID` 设为现有 D1 数据库 ID |
| 构建命令 | `npm test && npm run assets && npx cf build` |
| 部署命令 | `node scripts/release.mjs` |

脚本使用构建环境提供的 Cloudflare 账号 ID 和 API 令牌上传新版本，检查数据库和密钥绑定后才会切换流量。它只发布代码。数据库迁移和定时器变更需要单独处理。

发布后查看构建日志，确认发布的提交与 `main` 一致。登录云栈，核对原有监控和下一轮检查时间。若检查时间没有更新，请参阅[后台检查排查步骤](operations.md)。
