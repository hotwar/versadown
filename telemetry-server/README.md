# VersaDown 用量统计服务

这个 Go 服务为已主动同意统计的 VersaDown 桌面端接收事件，并以本机 SQLite 存储。管理者通过受控的 SSH 命令查询汇总。公网只开放官网 HTTPS 下的两个统计 POST 路径，Go 服务监听回环地址。上线步骤和权限见[部署手册](../docs/usage-statistics/deployment.md)。

## 构建和验证

需要 Go 1.24 或更新版本、C 编译器和系统 SQLite 开发库。生产构建使用仍获维护的 Go 版本和操作系统发布的安全更新。Debian 和 Ubuntu 构建依赖为 `build-essential` 和 `libsqlite3-dev`，运行依赖为 `libsqlite3-0`。请在与生产同架构的环境构建。

```sh
CGO_ENABLED=1 go test -tags libsqlite3 ./...
CGO_ENABLED=1 go vet -tags libsqlite3 ./...
CGO_ENABLED=1 go build -trimpath -tags libsqlite3 -o vd-telemetry .
```

本地启动示例使用新建的私有目录。启动后可以访问 `127.0.0.1:8787/healthz`，就绪状态返回 204。

```sh
data_dir="$(mktemp -d)"
chmod 700 "$data_dir"
./vd-telemetry serve -listen 127.0.0.1:8787 -db "$data_dir/usage.db"
```

## 接收

路径 | 方法与请求体 | 成功状态
--- | --- | ---
`/api/v1/usage/events` | POST，版本、安装标识及删除凭证、事件数组 | 204
`/api/v1/usage/delete` | POST，协议版本、安装标识及删除凭证 | 204
`/healthz` | GET，本机就绪检查 | 204

事件请求示例中的标识均为虚构值，真实客户端使用各自随机生成的 UUIDv4。

```json
{
  "schema_version": 1,
  "notice_version": 1,
  "installation_id": "0a452232-49b5-4d98-a3f6-1e2e1b879003",
  "deletion_token": "9305d9ae-a32a-4e11-9624-68cc473225ac",
  "events": [
    {
      "id": "feef4e1d-0e06-4dca-85c7-7f6bafa11bd1",
      "day": "2026-11-23",
      "app_version": "0.3.2",
      "os": "windows",
      "kind": "first_run",
      "profile": "new_profile"
    }
  ]
}
```

删除请求包含 `schema_version`、`installation_id` 和 `deletion_token`。仅保存凭证的 SHA-256 摘要。有效删除将清除对应安装实例的事件，并临时保留安装标识和凭证摘要约 32 天来阻止撤回前请求造成的重写。对同一有效凭证重复发删除请求，结果保持一致。删除请求可以先于同一实例的首次上报到达。

请求正文须为未压缩的 `application/json`，最多 32 KiB 和 50 条事件。校验全批结构后，在一个 SQLite 事务中写入。过期超过 30 天或领先服务端超过 1 天的记录逐条跳过。过期时间按 UTC 日历日计算。重传保持事件 ID 并由服务端去重。每个安装实例最多记录一次 `first_run`。每项任务只保留一次创建事件。多次实际重试可产生多个终态事件。

返回码 400 表示请求字段无效。403 表示证明校验失败。410 表示该实例已撤回。413 表示正文太大。415 表示媒体类型或编码无效。429 和 503 可稍后重试。Go 将事件接收并发最多限制为 12 个，为删除与健康检查预留独立的 4 个槽位。维护期可通过 `serve -disable-ingest` 暂停接收事件，继续受理删除并清理过期数据。

活动库保留最近 90 个 UTC 日历日的事件，包括当前日。服务启动及每小时清理过期事件、无事件的活动实例证明和到期撤回标记。清理使用 SQLite `secure_delete`，并尝试截断 WAL。查询正在占用 WAL 时，下次清理继续尝试。备份的有效期和恢复须按部署手册执行。服务不记录请求体、访问地址或请求标头。反向代理及云入口的访问和错误日志按部署配置独立处理。

## 管理报表

命令通过只读数据库连接查询，日期范围为包含起止日的 UTC 日历日。默认查询前七个已结束的 UTC 日。未指定 `-group` 时输出全区间去重汇总，可按 `day`、`os`、`version` 和 `category` 组合分组。`summary` 输出终端摘要，`csv` 输出 CSV。

```sh
vd-telemetry report -from 2026-11-01 -to 2026-11-21
vd-telemetry report -from 2026-11-01 -to 2026-11-21 -group day,os,version -format csv > usage.csv
vd-telemetry report -from 2026-11-01 -to 2026-11-21 -group category
```

- 首报按客户端认定的新配置、已有配置及无法判断统计。手机号、设备身份和账号均不参与去重。样本来自主动同意者，首报超过补报时限的安装可能缺少首报。配置目录删除、重装等操作可能产生新配置。
- 下载结果按实际终态事件计数。失败后重试并成功时，两次终态各计一次。同一安装跨系统、版本或日期组可在不同组各出现一次，因此直接求和会有重复。
- 新配置激活指首报所在 UTC 日为第 0 天，第 0 至第 6 天至少成功一次下载。报表同时显示已观察激活，以及结束完整观察窗的样本和其中激活数。
- 再次使用指激活成功日之后第 8 至第 14 天至少再次成功一次下载，分母只包含该观察窗完整结束的激活样本。激活和复用按首报的日、系统和版本分组，查询可使用日期区间之外的后续成功记录。开启分类分组时，未绑定下载类别的首报、启动及其分群统计位于空类别行。
- 离线补报、删除与过期会使同一区间的历史结果变化。报表仅覆盖已到达的同意样本，并标注当前观测时点对应的最后一个完整 UTC 日。公开接收接口可能收到伪造事件，统计适合观察产品使用趋势。

## 经验证的单实例数据副本

按已公布的权利请求流程验证操作者权限和申请人的凭证。命令通过标准输入接收与删除请求同格式的单个 JSON 对象，使用只读数据库，并通过标准输出返回该安装实例的现存记录。结果包含事件字段及告知版本。已撤回且仍有标记的实例可返回空记录。查无现存实例和凭证错误都返回同一错误。

```sh
vd-telemetry export-installation -db /var/lib/vd-telemetry/usage.db < verification.json
```

通过受控渠道处理含凭证的输入和含单实例事件的输出。避免将其留在命令参数、Shell 历史、日志或普通工单。将输出通过批准的方式传给已验证的申请人。如果命令报错，则丢弃该次不完整输出。
