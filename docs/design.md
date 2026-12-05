# 无服务器个人订单追踪系统：研究与架构设计方案（v2 定稿）

## 1. 系统定位与核心设计原则

本系统是一个**纯静态前端 + Google Drive 文件夹工作区（Google Sheets + 附件目录）**的个人购物全生命周期追踪工具，重点解决高频网购（服饰鞋靴多尺码试穿、一单拆多包裹发货、部分退货、多张信用卡核对退款、留存退货面单/二维码/小票照片）场景下手写 Markdown 笔记难以筛选、联动更新繁琐的问题。

### 已确认的核心架构准则
1. **零后端运维（Serverless Static SPA）**：前端编译为纯静态资源托管于 GitHub Pages，所有状态计算、单号解析与检索均在浏览器本地完成。
2. **一文件夹一数据库（1 Drive Folder = 1 Workspace DB）**：用户通过 Google Picker 指定一个 Google Drive 文件夹，应用自动在其中创建**核心 Google Sheet 数据库**与 **`attachments/` 附件子目录**（并按订单懒创建子目录存放发票、退货面单 PDF、门店退货二维码、打包拍照/视频等）。
3. **原生权限复用**：完全依托 Google 账号登录与 Google Drive 文件夹原生共享权限（Owner / Editor 可读写，Viewer 自动进入只读模式），采用 **`drive.file` 非敏感最小权限**，零服务端账号体系。
4. **离线物流策略（不连通快递官网）**：不调用第三方快递 API，通过保存快递单号、自定义追踪链接以及本地正则自动生成承运商官网链接实现一键查件。
5. **精简务实的业务约束**：
   - **纯 USD 计价**：统一美元（`USD`），订单表仅记录实付总额（`total_amount`），退货表支持可选记录退款金额（`refund_amount`），商品表不强制填单价。
   - **退货严格以“已退款（`refunded`）”为终态**：未收到信用卡退款前持续保留在待办/待对账视图中；同时**状态流转与节点日期解耦**，允许跳过中间日期（如不填退货送达日）直接推进至 `已退款`。

---

## 2. 无服务器架构：Google Drive 文件夹工作区与权限机制

### 2.1 Google Drive 中的数据库目录结构

用户只需在 Google Drive 中指定一个目标文件夹（如 `2026-Orders`），应用会自动维护如下结构，用户在原生 Google Drive 中打开也一目了然：

```text
📁 2026-Orders/                              ← 用户通过 Picker 指定的根文件夹（整体分享给协作者）
├── 📊 2026-Orders (OrderTracker DB).gsheet  ← 6 张工作表的核心数据库（Drive API 建于此目录内）
└── 📁 attachments/                          ← 应用自动创建的附件总目录
    ├── 📁 2026-11-27_marine-layer_S-3663501/ ← 按订单懒创建（仅该单有上传附件时才建）
    │   ├── order-confirmation.pdf
    │   └── return-label-usps.pdf
    └── 📁 2026-08-07_soccer.com_0438256363/
        ├── packing-photo.jpg
        └── dropoff-receipt.jpg
```

### 2.2 初始化与读写交互时序

**API 关键实现细节**：Google Sheets API v4 的 `spreadsheets.create` 不支持指定 `parents` 文件夹（会默认建在云盘根目录）。因此新建数据库必须先调用 **Google Drive API v3 `files.create`**（`mimeType: "application/vnd.google-apps.spreadsheet"`, `parents: [rootFolderId]`）将表格直接创建在目标文件夹中，再调用 **Sheets API v4 `spreadsheets.batchUpdate`** 初始化 6 张工作表及表头。

```mermaid
sequenceDiagram
    autonumber
    actor User as 用户浏览器 (GitHub Pages SPA)
    participant GIS as Google Identity Services
    participant Picker as Google Picker API
    participant Drive as Google Drive API v3
    participant Sheets as Google Sheets API v4

    User->>GIS: Google 登录 (scope: drive.file)
    GIS-->>User: 返回内存态 Access Token (有效期 1 小时)

    alt 新建数据库工作区
        User->>Picker: 调起文件夹选择器 (setSelectFolderEnabled = true)
        Picker-->>User: 返回用户选定的 rootFolderId (授权写入该目录)
        User->>Drive: files.create 创建数据库 Sheet (parents=[rootFolderId], 写入 appProperties)
        User->>Drive: files.create 创建 attachments/ 子目录 (parents=[rootFolderId])
        User->>Sheets: spreadsheets.batchUpdate 初始化 6 张工作表与表头，写入 _Meta
    else 同账号换设备自动发现已有数据库
        User->>Drive: files.list 按 appProperties 过滤本应用创建的 DB Sheet
        Drive-->>User: 自动返回该账号下所有历史数据库列表 (无需重选)
    else 打开他人共享的数据库
        User->>Picker: 在“与我共享”中点选目标 Sheet 文件
        Picker-->>User: 授予该用户对目标 Sheet 的 drive.file 权限
    end

    User->>Sheets: values.batchGet 一次请求拉取全库 6 张表
    Sheets-->>User: 返回数据 (前端内存建索引、聚合状态)

    opt 上传订单/退货附件 (发票/面单/二维码/照片)
        User->>Drive: 懒创建订单子目录 -> multipart/resumable 上传文件 -> 返回 fileId & webViewLink
        User->>Sheets: values.append 追加记录至 Attachments 工作表
    end
```

### 2.3 `drive.file` 权限在“指定文件夹 + 附件上传”下的精确边界与应对设计

采用 **`https://www.googleapis.com/auth/drive.file`**（**非敏感权限**，无需 Google CASA 安全审计、公开部署无红屏警告）时，其底层权限模型为 **Per-User, Per-File**，针对单人多设备与多人共享两种场景的设计对策如下：

| 使用场景 | `drive.file` 权限行为 | 系统对应的优雅处理方案 |
| :--- | :--- | :--- |
| **本人同账号多设备（电脑 + 手机）** | **完全透明互通**：只要使用同一套 OAuth Client ID，应用创建的 Sheet、`attachments/` 子目录及上传的所有附件，在本人任意设备上均拥有永久完整读写、预览和删除权限 | 创建 DB Sheet 时打上 `appProperties: { app: "order-tracker", role: "db_sheet" }`，换手机登录后自动通过 `files.list` 列出所有数据库 |
| **用户手工往该文件夹拖入的旧文件** | `drive.file` 不会把文件夹下**未经过本应用创建或点选**的存量文件暴露给 `files.list` | 正常附件通过应用内上传（支持拖拽、截图粘贴 `Ctrl+V`、手机拍照）；若需关联云盘里已有的旧文件，提供 **[从 Google Drive 选取关联]** 按钮（走 Picker 授权该单文件） |
| **共享给他人（User B）查看数据库与附件** | 将根文件夹分享给 User B 后，文件夹内所有文件自动继承 Drive 共享 ACL；但 User B 的 `drive.file` Token 需先点选一次 Sheet 才能调 Sheets API，且无法直接用 API `alt=media` 拉取 User A 上传的附件字节 | 1. User B 首次打开时在 Picker 点选该 Sheet 即可按 Viewer/Editor 权限加载；<br>2. 前端预览附件时，若 `alt=media` 返回 `403`（非本人上传），**自动降级使用 Google Drive 原生预览链接 `https://drive.google.com/file/d/{fileId}/preview`（内嵌预览或新标签页打开 `webViewLink`）**，依托 User B 浏览器 Google 登录态与文件夹继承权限直接查看下载，零额外授权弹窗！ |
| **协作者（Editor）也需上传附件** | User B 的 Token 尚未获得对共享 `attachments/` 目录的写入授权 | User B 首次点击“上传附件”时，弹窗引导其用 Picker 选中一次该共享 `attachments/` 文件夹即可获得写入权，上传后元数据写入 `Attachments` 表实现双向可见 |

### 2.4 纯前端无 Refresh Token 的会话续期与权限自适应
- **1 小时 Token 续期**：`access_token` 与 `expires_at` 存入 `sessionStorage` 防页面刷新丢失；发请求前检测剩余有效期 < 60 秒时先尝试 `requestAccessToken({ prompt: '' })` 静默续期，失败则在顶部弹出轻量重连提示，**表单草稿保留在内存与 `localStorage` 中绝不丢失**。
- **只读模式感知**：打开数据库时调用 `drive.files.get(fields="name,capabilities(canEdit)")`，若当前登录账号仅是 Viewer（`canEdit === false`），界面自动切换为只读视图。

---

## 3. 数据模型与 Google Sheet 6 表结构设计

### 3.1 为什么坚持“单文件 6 工作表关系模型”？
1. **全库 1 次请求拉完**：通过 `spreadsheets.values.batchGet` 一次性读取 `_Meta`、`Orders`、`Items`、`Shipments`、`Returns`、`Attachments` 共 6 张表（即便 1,000 单、5,000 件商品也仅 ~400KB，耗时 < 400ms），前端搜索、筛选、用卡统计均为 0ms 瞬时响应。
2. **原生表格可读可统计**：在 Google Sheets 中直接打开即可按商家或信用卡透视汇总消费与退款，不破坏表格生态。
3. **无多对多中间表**：严格遵循**一个商品行最多绑定 1 个正向物流 + 1 个反向退货单**的外键模型。

### 3.2 实体关系图（ERD）

```mermaid
erDiagram
    ORDERS ||--o{ ITEMS : "包含 (1:N)"
    ORDERS ||--o{ SHIPMENTS : "正向发货 (1:N)"
    ORDERS ||--o{ RETURNS : "逆向退货 (1:N)"
    ORDERS ||--o{ ATTACHMENTS : "关联附件 (1:N)"
    SHIPMENTS ||--o{ ITEMS : "承运商品子集 (1:N, 可空)"
    RETURNS ||--o{ ITEMS : "退回商品子集 (1:N, 可空)"

    ORDERS {
        string order_id PK "内部主键 ord_xxx"
        string merchant "商家名称 (如 marine layer)"
        string order_number "订单号或下单邮箱别名"
        string order_date "下单日期 YYYY-MM-DD"
        number total_amount "实付总金额 USD (如 1113.76)"
        string card "支付信用卡 (如 Amex Platinum CS 1002)"
        string status_override "手动覆盖 (空则自动推导 | cancelled | archived)"
        string return_deadline "退货截止日 (可选)"
        string attachments_folder_id "该订单在 attachments/ 下的子目录 ID (懒创建)"
        string notes "备注"
        string created_at "创建时间 ISO8601"
        string updated_at "更新时间 ISO8601"
    }

    ITEMS {
        string item_id PK "内部主键 itm_xxx"
        string order_id FK "所属订单 ID"
        string category "种类 (如 Sweater/Cleats, 可选)"
        string name "商品主名称 (如 Luxe Jersey Rugby Polo)"
        string variant "颜色或副标题 (如 Navy Graphic, 可选)"
        string sku "SKU或型号 (可选)"
        string size "尺码 (如 Large / 9.5 / 34-32)"
        number quantity "数量 (默认 1, 分批发货/部分退货时自动拆行)"
        string shipment_id FK "绑定的正向物流 ID (空表示未发货)"
        string decision "收货决策: undecided | keep | return | cancelled"
        string return_id FK "绑定的反向退货单 ID (空表示未退货)"
        string notes "备注"
        string updated_at "更新时间"
    }

    SHIPMENTS {
        string shipment_id PK "内部主键 shp_xxx"
        string order_id FK "所属订单 ID"
        string label "包裹别名 (如 Shipment 1, 可选)"
        string carrier "承运商 (USPS/FedEx/UPS/DHL, 可自动识别)"
        string tracking_number "快递单号 (纯字符串防精度丢失)"
        string tracking_url "官方追踪链接 (空则前端按单号自动拼接)"
        string status "pending | shipped | delivered"
        string ship_date "发货日期 YYYY-MM-DD (可选)"
        string deliver_date "送达日期 YYYY-MM-DD (可选)"
        string notes "备注"
        string updated_at "更新时间"
    }

    RETURNS {
        string return_id PK "内部主键 ret_xxx"
        string order_id FK "所属订单 ID"
        string return_method "退货方式: mail (邮寄) | in_store (到店)"
        string rma_number "退货授权号或门店备注 (可选)"
        string carrier "退货承运商 (邮寄适用)"
        string tracking_number "退货快递单号 (邮寄适用)"
        string tracking_url "退货追踪链接 (邮寄适用)"
        string status "见双路径状态机定义 (严格以 refunded 为终态)"
        string requested_date "申请退货日期 (可选)"
        string packed_date "打包日期 (可选)"
        string ship_date "寄出日期 (可选)"
        string deliver_date "退货送达日期 (可选)"
        string completed_date "商家确认完成退货日期 (可选)"
        string refunded_date "信用卡到账退款日期 (可选)"
        number refund_amount "预期或实际退款金额 USD (可选)"
        string notes "备注"
        string updated_at "更新时间"
    }

    ATTACHMENTS {
        string attachment_id PK "内部主键 att_xxx"
        string order_id FK "所属订单 ID"
        string target_type "挂载层级: order | shipment | return | item"
        string target_id "挂载实体 ID (如 return_id)"
        string category "分类: invoice | receipt | return_label | qr_code | photo | other"
        string file_name "文件名"
        string mime_type "MIME 类型 (image/jpeg, application/pdf 等)"
        number file_size "文件字节数"
        string drive_file_id "Google Drive 文件 ID"
        string web_view_link "Google Drive 预览/分享链接"
        string uploaded_by "上传者邮箱"
        string created_at "上传时间 ISO8601"
        string notes "备注"
    }
```

**第 6 张表 `_Meta`（键值配置表）**存储：
- `schema_version`（如 `1.0`）
- `root_folder_id`（该数据库所在的 Google Drive 根文件夹 ID）
- `attachments_folder_id`（`attachments/` 总目录 ID）
- `saved_cards`（历史常用信用卡列表 JSON，用于表单自动补全）
- `saved_merchants`（历史常用商家列表 JSON）

### 3.3 多数量分批发货 / 部分退货的“按需自动拆行（Split-on-Demand）”
- 单件商品默认 `quantity = 1`，直接绑定 `shipment_id` 和 `return_id`。
- 若某行 `quantity = N (N > 1)`，在分配到包裹或勾选退货时用户仅选中其中 `k (k < N)` 件，系统在同一次 `batchUpdate` 中执行原子拆行：原行数量改为 `k` 并绑定目标 `shipment_id`/`return_id`，同时复制生成一条数量为 `N - k` 的新商品行留在未分配池中。始终保持数据库零多对多表。

### 3.4 Google Sheets API 工程安全防护

**所有写入必须强制使用 `valueInputOption: "RAW"`！**
若使用默认的 `"USER_ENTERED"`，示例 2 的订单号 `0438256363` 会丢失前导 `0`，示例 1 的 22 位 USPS 单号 `9434636208310291051726` 会因超出 15 位浮点精度被截断为科学计数法 `9.43464E+21` 导致后 7 位永久损毁。所有 ID、单号、订单号、日期一律以 JSON String + `RAW` 写入，仅金额/数量/字节数以 JSON Number 写入。

- **行号漂移保护**：更新或删除行前，校验内存行索引对应的 Column A 主键 ID（或轻量预检 Column A 映射），防止用户在原生 Google Sheets 中手动插删行/排序后发生错行覆盖。
- **动态表头映射**：读写均按 Row 1 列名动态解析，支持平滑扩展新列。

---

## 4. 全链路状态机与多级进度推导

### 4.1 四级联动状态设计
1. **正向物流（`Shipments.status`）**：`pending`（待发） → `shipped`（已发货） → `delivered`（已送达）
2. **单品决策（`Items.decision`）**：`undecided`（待试穿决定） → `keep`（留下） | `return`（退货） | `cancelled`（缺货取消）
3. **逆向退货（`Returns.status`）**：区分**到店退货**与**邮寄退货**双路径，**统一严格以 `已退款 (refunded)` 作为终态**：

```mermaid
stateDiagram-v2
    direction LR
    state "决定退货 (创建退货单)" as Init
    [*] --> Init

    state "到店退货路径 (in_store)" as InStore {
        direction LR
        state "待到店退货 (pending)" as IS_Pending
        state "已完成退货 (return_completed)" as IS_Completed
        state "已退款 (refunded - 终态)" as IS_Refunded
        IS_Pending --> IS_Completed
        IS_Completed --> IS_Refunded
        IS_Pending --> IS_Refunded : 允许跳步
    }

    state "邮寄退货路径 (mail)" as Mail {
        direction LR
        state "待处理 (pending)" as M_Pending
        state "已申请退货 / 已打包 (顺序自由)" as M_Prep
        state "已邮寄 (shipped)" as M_Shipped
        state "已送达仓库 (delivered)" as M_Delivered
        state "已完成退货 (return_completed)" as M_Completed
        state "已退款 (refunded - 终态)" as M_Refunded

        M_Pending --> M_Prep
        M_Prep --> M_Shipped
        M_Shipped --> M_Delivered
        M_Delivered --> M_Completed
        M_Completed --> M_Refunded
        M_Shipped --> M_Completed : 允许跳过送达日
        M_Shipped --> M_Refunded : 见账单入账直接跳至已退款
    }

    Init --> InStore : 选择到店
    Init --> Mail : 选择邮寄
```

### 4.2 非阻塞跳步与自由日期机制（针对示例 2 习惯）
- **允许任意跳步**：在进度条上可直接点击任意后续节点（例如示例 2 寄出后不再关注送达日期，看到信用卡退款直接点 **`已退款`**），未经历的中间节点日期（如 `deliver_date`、`completed_date`）保持空白 `""`，彻底告别手写 `2026-0` 占位符。
- **`已申请退货` 与 `已打包` 顺序解耦**：邮寄退货准备阶段二者作为独立可勾选节点，无论先申请面单还是先装箱均可无阻推进。
- **日期快捷填充**：点击节点默认一键填入今天日期，也允许手动修改或留空。

### 4.3 订单级聚合状态自动推导规则表

| 优先级 | 订单展示状态 | 自动判定条件 | 典型对应示例 |
| :---: | :--- | :--- | :--- |
| 0 | **已取消 / 手动归档** | `Orders.status_override` 非空 | 商家砍单或手动强制归档 |
| 1 | **已下单（待发货）** | 所有有效商品均未绑定已发货的 `Shipment` | 刚下单未出单号 |
| 2 | **部分发货 / 运输中** | 存在商品未发货，或存在 `Shipment.status != delivered`（附带如 `2/6 包裹已送达`） | **示例 1**（Marine Layer 6 包裹分批发） |
| 3 | **已送达 · 待决定** | 所有有效商品已送达，且至少 1 件 `decision == undecided` | **示例 3**（3 双球鞋已收货待试穿） |
| 4 | **退货进行中 / 待退款** | 存在 `decision == return` 未绑定退货单，或任一 `Return.status != refunded`（细分标签如 `待寄出` / `退货在途` / `待信用卡退款`） | 退货未到账前始终保持可见提醒 |
| 5 | **已完结（全部留下）** | 所有有效商品 `delivered` 且 `decision == keep` | 试穿满意全部留下 |
| 6 | **已完结（部分退货已退款）** | 同时存在 `keep` 与 `return`，且所有 `Returns.status == refunded` | 买多码留一双、其余款项已退回信用卡 |
| 7 | **已完结（全部退货已退款）** | 所有有效商品均为 `return`，且所有 `Returns.status == refunded` | **示例 2**（确认信用卡退款入账后归档） |

---

## 5. 物流单号离线智能解析设计

客户端内置纯正则引擎，不向快递官网发起任何请求，解决空链接（`?`）和缺失 `https://` 协议问题：

| 承运商 | 客户端离线匹配规则 | 自动合成追踪链接 |
| :--- | :--- | :--- |
| **USPS** | `^(9[2345]\d{19,24}\|420\d{27,31})$` | `https://tools.usps.com/go/TrackConfirmAction?tLabels={num}` |
| **FedEx** | `^(\d{12}\|\d{15}\|\d{20})$` | `https://www.fedex.com/fedextrack/?trknbr={num}` |
| **UPS** | `^1Z[A-Z0-9]{16}$`（忽略大小写和空格） | `https://www.ups.com/track?tracknum={num}` |
| **DHL eCommerce** | 自定义链接含 `dhlglobalmail.com` 或 `GM`/`LX` 开头 | 优先保留用户粘贴的完整 URL（如示例 1 Shipment 1） |

- **协议规范化**：输入 `fedex.com/fedextrack/...`（如示例 3）自动补全 `https://`。
- **自定义链接优先**：用户填写有效链接时优先使用；留空或 `?` 时自动生成可点击官方链接。

---

## 6. 核心交互界面与高频提效设计

### 6.1 四大核心视图（桌面端 & 移动端 PWA 响应式）
1. **待办行动看板（Action Inbox — 默认首页）**：
   - **在途包裹**：集中展示未送达的正向包裹，一键跳转查件、一键 **[确认送达]**。
   - **已送达 · 待决定**：列出收货待试穿订单（展示距下单天数），勾选商品一键 **[留下]** 或 **[发起退货]**。
   - **退货待寄出 / 待到店**：处于 `pending` / `requested` / `packed` 的退货单，卡片直接展示关联的 **退货二维码 / 退货面单 PDF** 快捷打开按钮（去门店或邮局时掏手机即扫！）。
   - **待核对信用卡退款**：已寄出或已完成门店交接、但尚未 `refunded` 的退货单，**按信用卡分组汇总**（如 `Amex Platinum CS 1002`、`PPG Amex Platinum 1003`），核对完账单直接一键 **[确认已退款]** 归档。
2. **全部订单列表与多维检索**：按商家、信用卡、年份/时间段、聚合状态筛选，支持全文搜索商品名、颜色、尺码、订单号、单号后四位。
3. **订单详情页 / 抽屉**：
   - 顶栏：商家、订单号（一键复制）、日期、金额（USD）、支付卡、状态徽章。
   - **商品清单**：支持按包裹或款式分组，直观标注物流归属与试穿决策。
   - **正向物流组** & **逆向退货组**：独立进度条（支持任意节点点击跳步）、商品子集绑定（新建运单仅从未分配池勾选）、单号链接。
   - **附件区（Drive 工作区直连）**：支持按订单或退货单维度上传/拖拽/粘贴截图（发票、小票、面单 PDF、退货二维码、打包拍照），自动存入该订单专属 Drive 子目录，支持内联缩略图预览与 Drive 原生预览降级。
4. **Markdown 导入 & 用卡统计页**：一键导入历史手动笔记 + 按商家/信用卡的净消费与退货统计。

### 6.2 专属录入提效机制
1. **同款多色多码矩阵快速录入**：输入商品名一次 → 添加颜色/副标题 → 尺码框逗号批量输入（如 `9.5, 10, 10.5` 或 `Large, Larger`）→ 一键生成多条商品行。
2. **现有手动 Markdown 模版解析器**：直接粘贴你原有的 `# Order / # Shipping / # Return` 笔记（兼容单运单与多运单 `## Shipment N` 格式），自动清洗金额逗号、忽略 `?` 与 `2026-1` / `2026-12-0` / `2026-0` 占位符，预览解析结果后一键入库。
3. **商家与信用卡自动联想**：根据历史订单和 `_Meta` 自动提示 `marine layer`、`soccer.com`、`Amex Platinum CS 1002` 等常用词条，减少重复输入与拼写分裂。

---

## 7. 技术栈选型与分阶段实施计划

### 7.1 技术栈
- **前端框架**：React 19 + TypeScript + Vite（纯静态输出至 `dist/`，GitHub Actions 一键部署 GitHub Pages，支持 PWA 添加到手机主屏）。
- **样式与组件**：Tailwind CSS + shadcn/ui + Lucide Icons（高信息密度、深色模式、移动端抽屉交互友好）。
- **状态管理**：Zustand（全库内存索引、派生状态选择器、表单本地草稿缓存）。
- **Google API 封装**：原生 `fetch` 封装类型安全的 `DriveClient`（创建工作区 Sheet/子目录、文件上传、`appProperties` 发现、ACL 检测）与 `SheetsClient`（`batchGet`、`RAW` 模式 `batchUpdate`、行号主键校验），仅按需加载轻量 GIS 与 Picker 脚本。

### 7.2 分阶段实施路线（Implementation Roadmap）
- **Phase 1：工程底座与 Google Drive 工作区引擎**
  - 初始化 Vite + React + TS + Tailwind 项目骨架与 GitHub Pages 部署配置；
  - 实现 GIS 登录、Token 静默续期、Google Picker 选目录/选 Sheet；
  - 实现“指定文件夹创建 Sheet + `attachments/` + 初始化 6 张表”、`appProperties` 跨设备自动发现、`RAW` 模式原子读写引擎与行号防漂移校验。
- **Phase 2：全链路订单、多包裹拆行与双路径退货工作流**
  - 实现待办行动看板（含按信用卡分组的待退款视图）、全部订单检索与详情页；
  - 实现同款多色多码快速录入、未分配池绑定物流、多数量自动拆行；
  - 实现到店/邮寄退货双路径支持跳步状态机（以 `已退款` 为终态）与离线快递链接解析。
- **Phase 3：Drive 附件管理与历史 Markdown 笔记导入**
  - 实现订单级附件子目录懒创建、拖拽/粘贴/拍照上传（发票、退货面单、二维码、打包照片）及单人/协作者双模式预览；
  - 实现现有 Markdown 模版解析导入器（兼容示例 1/2/3 全部真实格式）及商家/用卡统计面板。
