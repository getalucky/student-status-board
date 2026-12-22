# 学生状态管理系统

给家教老师自用的单账号学生状态看板：按周一至周日分栏管理学生卡片，记录学习反馈，由模型从固定词表挑选表现标签，并按周生成可直接发给家长的反馈。数据只保存在本机 `data/` 目录，默认用 Tailscale 跨网访问，也可在同一 Wi-Fi 下局域网访问。

## 运行环境

- Windows 10 / 11
- Node.js 22 及以上（`npm` 随 Node 附带）
- Tailscale（可选，跨网访问用）
- NSSM（可选，仅注册后台服务时需要）

## 一键启动（推荐）

双击项目根目录的 `学生状态管理系统.cmd`，按菜单启动服务后打开 `http://127.0.0.1:3210`。

菜单顶部只在服务运行中显示地址：本机、局域网（只给一条，启动器按当前联网那块网卡自动挑）、跨网（绑过 Tailscale 才有）。启动器每次启动都会重写 `logs\access-urls.txt`（ASCII 的 `key=value`），菜单读的是同一份，两边显示的地址不会打架。

新电脑首次部署双击 `一键部署.cmd`，按提示完成安装和登录密码设置。

## 源码运行

```powershell
npm.cmd ci
npm.cmd run init      # 首次设置登录密码，写入 data/config.json
npm.cmd run build     # 构建前端到 web/dist
npm.cmd start         # 启动服务，默认 http://127.0.0.1:3210
```

也可以用 `npm.cmd run dev` 启动后端热重载。默认监听 `127.0.0.1:3210`，端口、数据目录、Cookie 安全策略等通过环境变量配置，例如 `PORT`、`HOST`、`DATA_DIR`、`COOKIE_SECURE`。

## 目录

- `server/` Fastify 后端（API、SQLite、模型调用、标签与反馈生成）
- `web/` Vue 3 前端源码（构建产物在 `web/dist/`，不入库）
- `shared/` 前后端共用词表
- `scripts/` 启动、初始化、停止、备份、重置密码、更新脚本
- `deploy/` Windows 安装、服务、Tailscale、备份任务脚本与运行库
- `tools/` 菜单调用的单项 `.cmd` 入口
- `data/` 运行时数据（`app.db`、`config.json`、`backups/`），不入库

## 备份与更新

- 自动备份：`data/backups/`，由部署脚本注册每天 03:00 的任务
- 手动备份：`npm.cmd run backup`
- 页面内「设置 → 备份与恢复」可导出 / 导入 JSON 业务数据
- 「检查更新」从 GitHub Release 获取更新包，也可以把更新包放入 `updates/` 离线更新
- 更新包直连 GitHub 失败会自动换镜像（`deploy/release.json` 的 `mirror_prefixes`），也可用 `SSB_UPDATE_MIRRORS` 环境变量覆盖（逗号分隔）

## License

MIT © 2026 getalucky。见 `LICENSE`。
