# 官网自托管部署与运维

本方案适用于运行 Nginx 与 systemd 的 Linux 官网服务器。现有 HTTPS 虚拟主机接收桌面端两条统计请求，Go 服务监听本机回环地址，SQLite 保存在同一台主机。管理人员通过 SSH 运行只读汇总报表。官网的一般访问、推广点击和安装包分发统计由各自的数据源处理。

## 所需权限

申请官网主机的 SSH 部署权限以及下列权限。操作命令以 Debian 系主机为例，根据实际发行版调整。

| 操作 | 所需权限 |
| --- | --- |
| 部署程序、管理常驻服务 | 受控安装程序及 systemd 单元，配置开机启动、重启和回滚 |
| 增加官网接口 | 修改官网 Nginx HTTPS 虚拟主机，运行 `nginx -t` 并重新加载。如果使用云前置服务，还需相应路由和日志权限 |
| 检查数据生命周期 | 访问服务状态、磁盘用量和受保护的数据目录，执行保留、删除及应急流程 |
| 导出汇总报表 | 登录指定 SSH 账户，由经授权人员执行汇总命令 |

生产发布前完成[统计发布核对](release-checklist.md)。分配独立服务账号，使用支持期内的 Go 工具链和系统维护的 SQLite 软件包。将数据库置于主机本地的加密持久卷，访问权限限于统计服务与经授权的运维人员。保持系统 UTC 时钟同步。公网安全组和主机防火墙只需保有官网原有入口，统计服务端口 `8787` 供本机使用。

## 安装 Go 服务

在与服务器系统和架构匹配的构建机上执行。Debian 系构建机需安装 `build-essential` 与 `libsqlite3-dev`，运行机需安装 `libsqlite3-0`。

```sh
cd telemetry-server
CGO_ENABLED=1 go test -tags libsqlite3 ./...
CGO_ENABLED=1 go build -tags libsqlite3 -trimpath -o vd-telemetry .
```

使用已有受控渠道上传二进制与本目录。以下命令在服务器上执行，当前目录为上传后的仓库目录。首次部署执行账号创建命令。更新部署时复用账号并保留现有状态目录。

```sh
sudo useradd --system --user-group --home-dir /var/lib/vd-telemetry \
  --shell "$(command -v nologin)" vd-telemetry
sudo install -o root -g root -m 0755 telemetry-server/vd-telemetry /usr/local/bin/vd-telemetry
sudo install -o root -g root -m 0644 docs/usage-statistics/vd-telemetry.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now vd-telemetry
curl --fail --silent --show-error --output /dev/null --write-out '%{http_code}\n' \
  http://127.0.0.1:8787/healthz
```

回环健康检查预期返回 `204`。通过 `systemctl status vd-telemetry`、`journalctl -u vd-telemetry` 和 `ss -ltn` 检查进程与监听地址。systemd 创建 `/var/lib/vd-telemetry`，模式 `0700`。数据库、WAL 与 SHM 应仅服务账户可读写。服务的健康检查留在回环地址。

## 接入现有 Nginx HTTPS 虚拟主机

将 [http 区配置](nginx/vd-telemetry-http.conf) 安装到现有 Nginx `http {}` 会读取的位置，例如 `/etc/nginx/conf.d/vd-telemetry-http.conf`。将 [HTTPS 路由配置](nginx/vd-telemetry-server.conf) 和 [代理配置](nginx/vd-telemetry-proxy.conf) 安装到 `/etc/nginx/snippets/`。在 `www.versadown.com` 现有的 `443` 虚拟主机内加一行。

```nginx
include /etc/nginx/snippets/vd-telemetry-server.conf;
```

```sh
sudo nginx -t && sudo systemctl reload nginx
```

现有证书和 HTTPS 策略继续生效。两个精确路径不缓存、不转发来源 IP、Cookie、User-Agent 或通用鉴权头。代理转发 JSON 内容类型及可供服务端拒绝压缩请求的编码声明。请求体上限为 32 KiB，入口按来源和总量限流限并发，删除使用独立的请求速率额度。Go 对请求体和并发另有硬限制。公网入口会见到来源 IP 以完成连接与内存限流，样例对这两个路径关闭访问日志并抑制含原始地址和请求行的常规错误日志。使用 `nginx -T` 检查继承的代理规则、错误页及上游路由，确保没有用站点重写、通用转发或内部错误页覆盖这两条接口的行为。避免在调试日志、追踪、流量镜像、请求采样和备份中留下请求体或删除凭据。网络连接未完成、路由识别之前的日志需随网站入口另行核对。这些日志安排适用于统计路径，其他官网页面继续沿用各自配置。 [Nginx 代理模块](https://nginx.org/en/docs/http/ngx_http_proxy_module.html) · [Nginx 限流模块](https://nginx.org/en/docs/http/ngx_http_limit_req_module.html)

如果官网前面已有 CDN、WAF、负载均衡或集中日志，逐层核查它们对这两条路径的请求体、标头、IP、缓存和日志行为。统计请求需要原样透传，来源地址只从受信代理范围还原，用于本机限流。未经核实的可伪造转发头不得用于归属或限流。前置服务的额外处理与保存期限应填入公开说明并完成对应评估。

## 上线验收

先使用独立测试库做合成事件测试，再使用创建后立即删除的一组测试记录验证真实代理路径。生产验证只在部署和隐私批准后执行。

- 以含合成 UUID 的合法 JSON `POST /api/v1/usage/events`，预期 `204`。原样重试，报表计数保持一致。请求合约见 [Go 服务说明](../../telemetry-server/README.md)。
- 使用同一安装编号与删除凭据调用 `POST /api/v1/usage/delete`，预期 `204`。再提交旧请求预期 `410`。报表中对应记录已删除。重复删除返回 `204`。
- 未授权方法、超过 32 KiB 的请求、未知字段、非 JSON 或压缩请求应被拒绝。确认 Nginx 和上游均未保存合成请求的唯一标记或来源地址。
- 在外网检查 `8787` 不可连接，`/healthz` 和统计报表没有通过公网转发。检查官网正常页面、版本检查和隐私说明仍可访问。
- 在终端及 CSV 中复核日期段、UTC 日期、版本、系统、分母和任务口径。桌面端在明确同意前应无统计请求，断网重连重试，关闭后应仅剩必要的删除请求。

## 报表与数据维护

按 UTC 统计。以下命令由经授权的管理员在 SSH 会话中执行。省略日期会查询最近七个完整 UTC 日，起止日期参数都包含在范围内。

```sh
sudo -u vd-telemetry /usr/local/bin/vd-telemetry report \
  -db /var/lib/vd-telemetry/usage.db -from 2026-11-01 -to 2026-11-07
umask 077
sudo -u vd-telemetry /usr/local/bin/vd-telemetry report \
  -db /var/lib/vd-telemetry/usage.db -from 2026-11-01 -to 2026-11-07 \
  -group day,os,version -format csv > vd-usage.csv
```

汇总口径见 [Go 服务说明](../../telemetry-server/README.md)。授权范围限产品管理。用于共享或长期保留前，检查小样本交叉组合的可识别性并执行公开说明中的保留策略。

服务在启动与运行期间自动清理 90 个 UTC 日前的原始事件。删除请求即时移除关联的在线原始数据，并保留拒绝迟到上报所需的安装编号和凭据哈希，32 个 UTC 日到期后由例行清理移除。监测数据库文件和 WAL 大小、可用磁盘、服务健康和版本补丁。失败监测用状态、计数和合成健康检查即可。

首发建议将统计数据库目录排除出常规主机备份及卷快照，保留受控的匿名汇总结果、服务配置和程序版本。若之后启用原始库备份，须先确认经批准的备份地点、加密措施、最短保留期、访问及恢复后的撤回和过期清理。恢复流程须具备独立于备份快照的撤回记录、避免日志含删除凭据，并在恢复后的库对接报表及接收请求前重新应用这些撤回。SQLite 在线备份使用一致性快照，避免在 WAL 模式下只复制活动中的 `usage.db`。 [SQLite Online Backup API](https://www.sqlite.org/backup.html)

## 暂停、升级与退出

发生错误、投诉或疑似泄露时，可在 systemd 单元的 `ExecStart` 增加 `-disable-ingest` 并重载、重启。事件路径暂停接收并返回 `503`，删除、自动清理及授权查询继续工作。修复后核对配置、进行合成测试，再恢复事件接收。发布统计关闭的客户端时省略 `VD_USAGE_TELEMETRY=1`。已有启用版仍可能上线，因此需要同时在服务端实施暂停。

升级 Go 程序时保留当前二进制及配置版本，先在单独的测试库验证新版本，再替换后重启并检查本机健康及官网其他请求。回滚前确认旧程序兼容当前数据库，避免为回滚恢复含已删除数据的旧快照。长期退出统计时，先暂停事件接收并处置在线数据、备份和报表，保留可用的删除请求与权利联系渠道，待退出流程完成后撤去两条代理线路和服务。记录实际发布、撤回、停用与销毁操作。

## 处理经核实的单实例请求

由指定运维人员在经批准的私密支持渠道上办理，详细受理规则见[发布核对](release-checklist.md)。请先联系当事人确认请求涉及的安装实例和本地状态。只有在需要核实关联记录时，才向当事人提供适合其系统的本机凭据提取和加密传输指引。不要要求上传整个数据库或下载任务记录。

当前客户端将统计数据库 `usage-statistics.sqlite` 保存在 VersaDown 的系统应用数据目录内，经客户端同意后，在 `usage_consent` 保存活动实例的安装编号和删除凭据。若已关闭且删除仍待确认，相关凭据位于 `usage_deletion`。经授权的当事人可以用本机只读的 SQLite 工具生成单实例凭据文件。以下命令以仍处于授权状态的 macOS 或 Linux 本机为例。由支持人员先核实具体路径；若待确认的是已撤回实例，则查询 `usage_deletion`。

```sh
umask 077
vd_proof_file=$(mktemp)
sqlite3 -readonly "/path/to/usage-statistics.sqlite" \
  "SELECT json_object('schema_version',1,'installation_id',installation_id,'deletion_token',deletion_token) FROM usage_consent;" \
  > "$vd_proof_file"
```

文件包含能够发起删除的凭据，仅经已批准的加密渠道交给指定运维人员。请勿把文件内容复制到命令历史或工单。运维人员在 SSH 会话中将经安全接收的凭据作为标准输入，通过 Go 命令校验并导出单实例记录。下载、交付和临时留存均使用权限受限的位置。

```sh
umask 077
sudo -u vd-telemetry /usr/local/bin/vd-telemetry export-installation \
  -db /var/lib/vd-telemetry/usage.db < verified-proof.json > installation-events.json
```

办结后清理两端临时凭据和处理副本。凭据丢失时由隐私受理人员核对其他合法且必要的处理方式。未核实前不得公开单实例原始记录。经核实的人工删除应通过接收程序的删除接口完成。
