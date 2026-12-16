# NeiGong-Data 文档中心

本目录是 **`NeiGong-Data`**（`neigong-ai/neigong-data`）的唯一事实源（Single Source of Truth），完整记录平台定位、DSH Cordis 内核架构、NL2SQL + 文档检索双引擎、WebUI 设计规范、Streamable HTTP MCP 契约与演进路线。

## 目录结构

```text
neigong-data/docs/
├── 01-项目概览.md            # 产品定位、三角色 RBAC 与净室开源基线
├── 02-整体架构.md            # DeepSeek DSH Cordis 内核、20 张核心 ng_* 表与手绘架构图
├── 03-双引擎体系.md          # 只读 NL2SQL（MDL/Vanna/脱敏）+ 多格式文档摄取与 RRF 混合检索
├── 04-业务功能与UI规范.md     # 6 大工作台模块与 Swiss Monochrome UI 设计准则
├── 05-MCP与内功台集成.md     # Streamable HTTP MCP 契约、发布组隔离与 @dsh-neigong/data-app 集成
├── 06-部署与运维.md          # Docker Compose、源码部署、AES-256-GCM 凭据加密与环境变量
├── 07-测试与验收.md          # 自动化 E2E 测试套件与浏览器真机验收标准
└── 08-未来规划.md            # Roadmap（ee_jwt 保权、异构数据源与生态扩展）
```
