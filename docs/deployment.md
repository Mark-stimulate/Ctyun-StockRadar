# 第一次搭建云栈

云栈运行在 Cloudflare 上。Workers 负责提供网页和定时查询库存，D1 是保存监控记录、团队账号和配置的数据库。部署完成后，你会得到一个网址，团队成员通过浏览器登录即可使用。

如果你已经有一个运行中的云栈网站，请看[升级指南](upgrade.md)，继续使用原来的数据库。

## 1. 准备账号和工具

- 一个能创建 Workers 和 D1 数据库的 Cloudflare 账号。
- 一对[天翼云访问密钥](https://www.ctyun.cn/document/11071117/11092506)，包括 Access Key 和 Secret Key。为它们授予查询地域、可用区和弹性云主机规格的权限。
- 一台安装了 Git、Node.js 24、npm 和 OpenSSL 的电脑。下面的命令适用于 macOS、Linux 或 Windows 的 Git Bash。

下载代码并运行本地测试。测试使用模拟的天翼云和企业微信接口，不会向真实群聊发消息。

```sh
git clone https://github.com/Mark-stimulate/Ctyun-StockRadar.git
cd Ctyun-StockRadar
npm ci
npm test
```

## 2. 创建数据库

在同一个终端登录 Cloudflare，按提示授权，然后创建数据库。

```sh
npx cf auth login
npx cf d1 create --name ctyun-stockradar --primary-location-hint apac
```

复制命令返回的数据库 ID（一串带连字符的字符），替换下面的 `你的数据库ID`。第一行告诉部署工具要使用哪个数据库，第二行按顺序创建云栈需要的数据表。

```sh
export STOCK_D1_ID='你的数据库ID'
npx cf d1 migrations apply "$STOCK_D1_ID" --dir migrations
```

## 3. 部署网站并设置登录密码

先生成一把随机密钥。云栈用它加密你稍后在网页上填写的天翼云访问密钥。请把结果保存到密码管理器中。如果丢失这把密钥，云栈将无法读取之前保存的天翼云凭据。

```sh
openssl rand -base64 32
```

在刚才设置过 `STOCK_D1_ID` 的终端执行部署命令。

```sh
npm run deploy
```

部署时如果出现密钥输入提示，按下表填写。部署后也可以在 Cloudflare 控制台打开 **Workers & Pages → ctyun-stockradar → 设置 → 运行时变量和密钥**，将缺少的项目添加为「密钥」。

| 名称 | 填什么 |
| --- | --- |
| `ADMIN_PASSWORD` | 自己设置的管理员登录密码，长度 8–128 个字符 |
| `MONITOR_SECRET_KEY` | 上一步用 OpenSSL 生成的随机值 |

打开部署命令返回的网址，用账号 `admin` 和刚设置的密码登录。不要把密码、密钥或机器人地址提交到 GitHub。

## 4. 连接天翼云

打开「监控设置」→「天翼云凭据」→「连接 API 凭据」，填写天翼云 Access Key 和 Secret Key。保存后，如果页面显示「演示数据」，请点击「进入实时监控」。演示模式只展示示例数据。

也可以在 Cloudflare 中直接添加 `CTYUN_AK` 和 `CTYUN_SK` 两个密钥。如果网页上已经保存过天翼云凭据，云栈会优先使用网页中保存的那一对。使用额外密钥时，请留意[自动发布脚本的配置限制](upgrade.md)。

## 5. 接收企业微信群提醒（可选）

如果只在网页上查看库存，可以跳过这一步。

1. 在要接收消息的企业微信群中添加群机器人，复制机器人的 Webhook 地址。它决定了补货提醒会发到哪个群。
2. 在第 3 步的 Cloudflare 密钥页面添加 `WECOM_WEBHOOK_URL`，值为完整的 Webhook 地址。保存并部署更改。
3. 回到云栈的「监控设置」，确认「企业微信补货通知」显示已配置。按照[首页示例](../README.md)创建监控并勾选通知。

## 6. 确认后台在工作

在「库存概览」添加一条实时监控。等待一个检查周期后，点击这条监控右侧的「…」，查看最近检查时间和库存状态。「售罄」也是一次有效的查询结果。若检查时间一直为空，请看[后台检查排查步骤](operations.md)。

> [!WARNING]
> 监控详情中的「发送模拟通知」会在二次确认后向真实企业微信群发消息。验证部署和后台检查都无需点击这个按钮。
