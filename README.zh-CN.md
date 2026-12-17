# Track My Order — 无服务器个人订单追踪系统

[English](README.md) | **简体中文**

基于 **GitHub Pages（纯静态前端） + Google Drive 文件夹工作区（7 表 Google Sheets Schema v2.0 + `images/` 压缩缩略图 + `attachments/` 原件附件 + `README.txt`）** 的个人购物订单全生命周期追踪工具。零后端运维，权限完全复用 Google 账号与 Google Drive 原生文件分享机制，全面适配桌面端与 **iPhone Safari PWA**，内置 **English（默认） / 简体中文** 双语切换。

## 核心特性
- **一文件夹一数据库（`My Drive / Applications / Track-My-Order/` · `drive.file` 非敏感最小权限）**：默认在 `我的云端硬盘 / Applications / Track-My-Order/`（也可自选父目录，内置分步引导模式、SVG 动画示意与高级参数模式）初始化 7 张规范化工作表（`_Meta`、`Orders`、`Items`、`Shipments`、`Returns`、`Attachments`、`Entities`）、自动极致压缩的商品图目录 `images/`、`attachments/` 原件附件子目录以及带 App 直达链接的 `README.txt`；支持单段紧凑短码 URL 直连（`#/open/<token>`，向下兼容旧链接）、无权限引导与一键解锁、App 内发送 Google Drive 邀请邮件及数据库信息查看/重命名/移动/回收站管理；强制 `RAW` 写入与纯文本列格式，保护前导零订单号、卡号末位与 22 位快递单号永不截断。
- **严格 ID 索引的商家、快递与结构化信用卡目录（`Entities` 表）**：商家、快递与信用卡全部通过主键 ID（`merchant_id`、`carrier_id`、`payment_card_id`）严格关联，告别字符串值匹配；支持为每个商家配置**默认退货窗口计算规则**（新建订单自动带出，支持单笔覆盖与一键重置），并支持在设置页结构化配置信用卡（**发卡行**、**卡产品名称**、**最多 5 位纯数字尾号**、**持卡人**与**备注**）。
- **全链路状态与单号分组演进**：商品清单按「待寄出 → 运输中（按正向快递单号）→ 已送达·待决定 → 已自留 / 退货流程（按退货单号/门店）」演进，支持多数量商品按需自动拆行（Split-on-Demand）。
- **商品图片三层自动复用**：可选配置商品图片（粘贴官网链接或相册上传至 Drive），无图不占位，同款不同尺码（相同 SKU 或款式+颜色）自动共享同一张图片。
- **退货窗口 `N` 天 / `N-10` 提醒**：支持按 `下单日 / 发货日 / 送达日` 自动计算提前 10 天提醒日与最终截止日，置顶待办清单。
- **双路径退货 + 信用卡对账**：支持邮寄退货与到店退货，允许跳过中间日期直达终点，严格以「已退款」完结；针对部分退货金额难算痛点提供可选留空、同款均摊、含税折扣比例估算与到账补录。
- **离线快递单号识别**：不连通任何物流官网，客户端离线识别 USPS / FedEx / UPS / DHL / OnTrac 单号并自动生成可点击官网追踪链接。
- **iPhone Safari PWA 兼容**：支持添加到主屏幕独立运行、安全区毛玻璃底栏、16px 防缩放表单、iOS Standalone 模式 OAuth 全页跳转登录与免 Picker 云盘一键建库。

## 本地启动
```bash
npm install
npm run dev
```
按 [`docs/google-cloud-setup.md`](docs/google-cloud-setup.md) 在 `.env.local`（本地开发）或 GitHub Actions Variables（生产部署）中配置服务端构建环境变量 `VITE_GOOGLE_CLIENT_ID` 与 `VITE_GOOGLE_API_KEY`。

## 版本控制与部署到 GitHub Pages（`release` 快照分支）
- **`main` 分支（开发分支）**：日常小步提交开发代码与版本 Tag（`vX.Y.Z`），推送时自动触发 [`.github/workflows/ci.yml`](.github/workflows/ci.yml) 执行类型检查、单元测试和构建验证；
- **`release` 分支（版本快照分支）**：独立于 `main` 的线性发布分支，**每个版本严格对应 1 个汇总快照 commit**（`release: v0.1.0` → `v0.2.0` → `v0.3.0` → …），推送时触发 [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml) 自动部署至 GitHub Pages。

发布新版本时请使用 [`scripts/release.sh`](scripts/release.sh)（**切勿**直接 `git merge main` 到 `release`）：
```bash
# 先预览校验与将要生成的发布提交
./scripts/release.sh 0.4.0 --dry-run

# 自动在 main 完成版本 bump 与打 tag，向 release 追加 1 条快照 commit 并推送发布
./scripts/release.sh 0.4.0 --push
```

## 文档索引
- Google Cloud Console 部署者配置指南：[`docs/google-cloud-setup.md`](docs/google-cloud-setup.md)
- 系统架构与 7 表 Schema v2.0 设计方案：[`docs/design.md`](docs/design.md)
- 开源协议：[MIT](LICENSE)
