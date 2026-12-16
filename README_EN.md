<div align="center">

# NeiGong-Data

**Open-Source Agentic NL2SQL, Multi-Format Document Knowledge Base & Native MCP Server Platform**

*Clean-room Apache-2.0 platform powered by DeepSeek DSH (MIT) — unifying Read-Only Semantic NL2SQL, Visual Page-Level Document RAG, and Scoped Streamable HTTP MCP Publishing.*

[![License](https://img.shields.io/badge/License-Apache--2.0-18181b.svg)](./LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.0-18181b.svg)](https://nodejs.org/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16%2B-18181b.svg)](https://www.postgresql.org/)
[![MCP](https://img.shields.io/badge/Protocol-MCP%202025--03--26-2563eb.svg)](https://modelcontextprotocol.io/)

[简体中文](./README.md) | **English**

</div>

---

## Overview

**NeiGong-Data** unifies structured analytics (NL2SQL), unstructured enterprise document Q&A (Visual Page-Level RAG), and external AI Agent distribution (Native Streamable HTTP MCP Server) inside a clean, self-hosted **20-table PostgreSQL** architecture.

### Key Highlights

- **Unified Hybrid Ask (Auto-Routing + Real SSE Streaming)**: Automatically determines whether a question needs SQL queries, policy documents, or **both in parallel**—returning interactive charts (bar / line / pie + PNG export), tabular rows, editable read-only SQL, and clickable page citations in a single turn.
- **Enterprise Multi-Format Document Pipeline**: Async background ingestion queue with live progress stages, SHA-256 deduplication, original file download, deep **DOCX** (heading hierarchy + merged-cell Markdown tables), **PPTX** (slides + speaker notes), **XLSX** (merged-cell expansion + repeated header rows across split chunks), **PDF** (`pdftotext` + heading detection + scanned page detection + VLM / external OCR hooks), **144 DPI visual page image previews**, and **3-signal RRF Hybrid Retrieval** (BM25 + Dense Embedding Cosine + Hierarchical Outline Tree).
- **Native Streamable HTTP MCP Server**: Every publish group operates as an isolated JSON-RPC 2.0 MCP Server (`POST /api/mcp/v1/projects/:pid`) supporting `initialize`, `tools/list`, and `tools/call` (`ask_hybrid`, `ask_data`, `list_tables`, `run_readonly_sql`, `ask_doc`, `search_documents`), strictly scoped by datasource/KB allowlists and column masking rules—ready for **Cursor, Claude Desktop, Octop, NeiGong Desktop**, and Python MCP clients.
- **Enterprise Security & Governance**: 3-role project RBAC (`project_admin` / `maintainer` / `viewer`), **AES-256-GCM** encryption at rest for database passwords and LLM API keys, **6 column-level data masking rules** (`none`, `phone`, `id_card`, `name`, `email`, `hide_detail`), feedback-to-example tuning flywheel, global session auditor, and ECharts token/cost observability.
- **Zero-Key Quickstart & Bring-Your-Own-LLM**: Works out of the box with its built-in deterministic semantic planner and hybrid ranker; connect DeepSeek, OpenAI, Qwen, Zhipu, or local Ollama anytime for live `stream: true` generation and dense vector retrieval.

---

## Architecture

![NeiGong-Data Architecture](./docs/screenshots/architecture.jpg)

---

## Screenshots

| Unified Hybrid Ask (SQL + Chart + Citations) | Visual Document Reader (TOC + Page PNG + Chunks) |
| :---: | :---: |
| ![Hybrid Ask](./docs/screenshots/ask-hybrid.png) | ![Document Reader](./docs/screenshots/knowledge-reader.png) |

| Native MCP Server Studio (`tools/list` & `tools/call`) | ECharts Token & Cost Observability |
| :---: | :---: |
| ![MCP Studio](./docs/screenshots/mcp-studio.png) | ![Admin Observability](./docs/screenshots/admin-observability.png) |

---

## Quickstart

### Docker Compose (Recommended)

Includes Node.js 22, PostgreSQL 16, LibreOffice, `poppler-utils`, and CJK fonts:

```bash
git clone https://github.com/neigong-ai/neigong-data.git
cd neigong-data

docker compose up -d --build
docker compose exec neigong-data npm run seed:demo
```

Open **http://127.0.0.1:8094** and sign in with the seeded demo admin: `admin` / `Admin@NeiGong2026!`.

### Local Source Setup

Requires **Node.js >= 22** and **PostgreSQL 16+** (optional: `poppler` and `libreoffice` for PDF/Word/PPT visual page rendering):

```bash
npm install
cd webui && npm install && npm run build && cd ..

export NEIGONG_DATABASE_URL="postgresql://neigong:password@127.0.0.1:5432/neigong_data"
npm run seed:demo
npm start
```

---

## Connect Any MCP Client & Native DSH Neigong Integration

Create or open an MCP Service under **MCP 服务发布** (`/mcp`) and copy the endpoint & Bearer token:

```json
{
  "mcpServers": {
    "neigong-data": {
      "type": "http",
      "url": "http://127.0.0.1:8094/api/mcp/v1/projects/proj_enterprise_demo",
      "headers": {
        "Authorization": "Bearer ngk_demo_neigong_oss_2026"
      }
    }
  }
}
```

### Native Collaboration inside DSH Neigong

When connected to **DSH Neigong** as a standard Streamable HTTP MCP Enterprise Connection alongside the zero-dependency `@dsh-neigong/data-app` plugin, employees get inline interactive charts, editable read-only SQL verification, expandable policy citations, and a right-sidebar Data Atlas & Knowledge Search directly inside Neigong's native chat workspace—with zero local credentials:

| Native Chat Inline Chart + Right-Sidebar Data Atlas | Read-Only SQL Verification + Policy Hybrid Search | Monthly Trend Chart + Schema & Masking Atlas |
| :---: | :---: | :---: |
| ![Neigong Hybrid Chat](./docs/screenshots/neigong-chat-hybrid.png) | ![Neigong SQL & Knowledge](./docs/screenshots/neigong-sql-knowledge.png) | ![Neigong Trend & Atlas](./docs/screenshots/neigong-trend-atlas.png) |

---

## Environment Variables

| Variable | Default | Description |
| :--- | :--- | :--- |
| `NEIGONG_DATABASE_URL` | *(required)* | PostgreSQL connection string (`DATABASE_URL` also supported) |
| `NEIGONG_HOST` | `127.0.0.1` | Bind host (`0.0.0.0` inside Docker) |
| `NEIGONG_PORT` | `8094` | HTTP listening port |
| `NEIGONG_JWT_SECRET` | dev fallback | JWT signing secret (set a strong 32+ byte secret in production) |
| `NEIGONG_SECRET_KEY` | JWT secret | AES-256-GCM master key for datasource passwords & model API keys |
| `NEIGONG_STORAGE_DIR` | `.local/uploads` | Persistent directory for uploaded files, SQLite DBs, and page PNGs |

---

## Testing

```bash
npm test
```

Runs end-to-end integration tests against an ephemeral PostgreSQL database covering all 20 tables, RBAC, CSV-to-SQLite import, read-only SQL guards, column masking, AES-256-GCM encryption, SSE streaming, multi-turn follow-ups, real `.docx` & `.xlsx` ingestion + PNG page rendering, SHA-256 deduplication, RRF hybrid retrieval, and JSON-RPC 2.0 MCP protocol enforcement.

## License

Licensed under the [Apache License 2.0](./LICENSE).
