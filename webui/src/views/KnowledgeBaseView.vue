<template>
  <div class="ng-page">
    <!-- ==================== LEVEL 1: KNOWLEDGE BASES OVERVIEW ==================== -->
    <template v-if="!activeKb">
      <div class="ng-page-header">
        <div>
          <h1 class="ng-page-title">文档知识库</h1>
          <p class="ng-page-subtitle">支持 PDF、Word、PPT、Excel、Markdown 等多格式深度解析、原件页图预览与混合检索。</p>
        </div>
        <div class="ng-actions" v-if="canManage">
          <el-button type="primary" @click="kbDialog = true">+ 新建知识库</el-button>
        </div>
      </div>

      <div class="ng-filter-bar">
        <div class="ng-inline-search">
          <el-icon><Search /></el-icon>
          <input v-model="kbSearch" placeholder="搜索知识库名称或说明..." />
        </div>
        <span class="ng-toolbar-desc">共 {{ filteredKbs.length }} 个知识库</span>
      </div>

      <div v-if="filteredKbs.length" class="ng-kb-grid">
        <div v-for="kb in filteredKbs" :key="kb.id" class="ng-kb-card" @click="enterKb(kb)">
          <div class="ng-kb-card-head">
            <div class="ng-kb-card-brand">
              <div class="ng-row-icon ng-row-icon--dark">KB</div>
              <div class="ng-kb-card-titles">
                <div class="ng-kb-card-name">{{ kb.name }}</div>
                <div class="ng-kb-card-sub">
                  {{ strategyLabel(kb.chunk_config_json?.strategy) }} · {{ kb.chunk_config_json?.chunk_size || 600 }} 字/段
                </div>
              </div>
            </div>
            <span class="ng-chip ng-chip--blue"><span class="ng-dot blue"></span>已就绪</span>
          </div>

          <p class="ng-kb-card-desc">{{ kb.description || '支持 PDF / Word / PPT / Excel / Markdown 自动解析、表格保护与原件溯源。' }}</p>

          <div class="ng-kb-stats">
            <div class="ng-kb-stat">
              <span class="ng-kb-stat-val">{{ kb.doc_count || 0 }}</span>
              <span class="ng-kb-stat-lbl">文档数</span>
            </div>
            <div class="ng-kb-stat">
              <span class="ng-kb-stat-val">{{ kb.total_pages || 0 }}</span>
              <span class="ng-kb-stat-lbl">总页数</span>
            </div>
            <div class="ng-kb-stat">
              <span class="ng-kb-stat-val">{{ kb.chunk_count || 0 }}</span>
              <span class="ng-kb-stat-lbl">检索分段</span>
            </div>
            <div class="ng-kb-stat">
              <span class="ng-kb-stat-val">{{ formatBytes(kb.total_bytes) }}</span>
              <span class="ng-kb-stat-lbl">体积</span>
            </div>
          </div>

          <div class="ng-kb-card-foot" @click.stop>
            <span class="ng-kb-time">更新于 {{ formatTime(kb.last_doc_at || kb.updated_at || kb.created_at) }}</span>
            <div class="ng-actions">
              <button v-if="canManage" class="ng-ghost-btn ng-ghost-btn--danger" @click="deleteKb(kb)">删除</button>
              <button class="ng-ghost-btn ng-ghost-btn--bordered" @click="enterKb(kb)">打开知识库 →</button>
            </div>
          </div>
        </div>
      </div>

      <div v-else class="ng-card ng-empty">
        <div style="font-weight: 600; color: var(--ng-ink); margin-bottom: 6px">暂无文档知识库</div>
        <div>点击右上角「新建知识库」，上传企业制度或业务文档即可在智能问答中直接引用。</div>
      </div>
    </template>

    <!-- ==================== LEVEL 3: 2-PANE DOCUMENT READER (IMAGE + TEXT + CHUNKS) ==================== -->
    <template v-else-if="reader.docId">
      <div class="ng-drill-shell">
        <div class="ng-drill-crumb">
          <button class="ng-back-link" @click="closeReader">← 返回文档列表</button>
          <span class="ng-drill-sep">/</span>
          <span class="ng-row-icon" style="width: 28px; height: 28px; font-size: 10px">
            {{ extOf(reader.doc?.filename) }}
          </span>
          <strong style="font-size: 15px">{{ reader.doc?.filename || '加载中...' }}</strong>
          <span v-if="reader.doc" class="ng-chip">{{ reader.doc.page_count }} 页 · {{ reader.chunks.length }} 个分段</span>
          <span v-if="reader.doc?.parse_meta_json?.parser" class="ng-chip ng-mono">{{ parserLabel(reader.doc.parse_meta_json.parser) }}</span>
        </div>
        <div class="ng-actions" v-if="reader.doc">
          <a
            v-if="reader.doc.has_original_file"
            class="ng-ghost-btn ng-ghost-btn--bordered"
            :href="downloadDocUrl(reader.doc.id)"
            target="_blank"
            rel="noopener"
            style="text-decoration: none"
          >
            下载原件
          </a>
          <el-button v-if="canManage" size="small" :loading="reindexingId === reader.doc.id" @click="reindexDoc(reader.doc)">重新解析</el-button>
          <button v-if="canManage" class="ng-ghost-btn ng-ghost-btn--danger" @click="deleteDoc(reader.doc)">删除文档</button>
        </div>
      </div>

      <div v-if="reader.loading" class="ng-card ng-empty">正在读取文档目录、原件页图与分段...</div>
      <div v-else-if="reader.doc" class="ng-reader-grid">
        <!-- Left: Document Outline / TOC -->
        <aside class="ng-card ng-toc-card">
          <div class="ng-card-head">
            <span class="ng-card-head-title">章节目录</span>
            <span class="ng-toolbar-desc">{{ reader.doc.page_count }} 页</span>
          </div>
          <div class="ng-toc-body">
            <div v-if="!(reader.doc.tree_index_json || []).length" class="ng-empty" style="padding: 24px 8px">未识别到章节标题</div>
            <div v-for="node in (reader.doc.tree_index_json || [])" :key="node.node_id" class="ng-tree-node">
              <div class="ng-tree-root" :class="{ active: reader.activeNodeId === node.node_id }" @click="selectTreeNode(node)">
                <span class="ng-tree-label">{{ node.title }}</span>
                <span class="ng-mono ng-tree-range">P{{ node.start_page }}</span>
              </div>
              <div v-if="node.children?.length" class="ng-tree-children">
                <div
                  v-for="ch in node.children"
                  :key="ch.node_id"
                  class="ng-tree-child"
                  :class="{ active: reader.activeNodeId === ch.node_id }"
                  @click="selectTreeNode(ch)"
                >
                  <span class="ng-tree-label">{{ ch.title }}</span>
                  <span class="ng-mono ng-tree-range">P{{ ch.start_page }}</span>
                </div>
              </div>
            </div>
          </div>
        </aside>

        <!-- Right: Clean Content Card with Switcher (Visual Page Image | Extracted Text | Retrieval Chunks) -->
        <section class="ng-card ng-content-card">
          <div class="ng-card-head">
            <div class="ng-segmented">
              <button
                v-if="activePageHasImage"
                class="ng-segmented-btn"
                :class="{ active: reader.view === 'image' }"
                @click="reader.view = 'image'"
              >
                原件页面
              </button>
              <button class="ng-segmented-btn" :class="{ active: reader.view === 'original' }" @click="reader.view = 'original'">
                解析文本
              </button>
              <button class="ng-segmented-btn" :class="{ active: reader.view === 'chunks' }" @click="reader.view = 'chunks'">
                检索分段 ({{ activePageChunks.length }})
              </button>
            </div>

            <div class="ng-page-nav">
              <div v-if="reader.view === 'image' && activePageHasImage" class="ng-zoom-bar">
                <button class="ng-mini-pg" @click="reader.zoom = Math.max(60, reader.zoom - 15)">−</button>
                <span class="ng-mono" style="font-size: 11px; color: var(--ng-ink-muted)">{{ reader.zoom }}%</span>
                <button class="ng-mini-pg" @click="reader.zoom = Math.min(160, reader.zoom + 15)">+</button>
              </div>
              <span class="ng-toolbar-desc">第 {{ reader.pageNo }} / {{ reader.doc.page_count }} 页</span>
              <div v-if="(reader.doc.pages_json || []).length > 1" class="ng-page-pills-inline">
                <button
                  v-for="p in (reader.doc.pages_json || [])"
                  :key="p.page"
                  class="ng-mini-pg"
                  :class="{ active: reader.pageNo === p.page }"
                  @click="reader.pageNo = p.page"
                >
                  P{{ p.page }}
                </button>
              </div>
            </div>
          </div>

          <!-- View A: Real Rendered High-Res Visual Page Preview -->
          <div v-if="reader.view === 'image' && activePageHasImage" class="ng-reader-body ng-image-stage">
            <img
              :src="pageImageUrl(reader.doc.id, reader.pageNo)"
              :alt="`${reader.doc.filename} 第 ${reader.pageNo} 页`"
              class="ng-page-img"
              :style="{ width: `${reader.zoom}%` }"
            />
          </div>

          <!-- View B: Clean Extracted Markdown / Text -->
          <div v-else-if="reader.view === 'original'" class="ng-reader-body">
            <div v-if="isCurrentPageScanned" class="ng-scan-banner">
              当前页检测到无内嵌文字层（扫描件）。如需自动识别扫描件文字与表格，请在「解析与检索设置」中接入视觉模型或外部 OCR 服务。
            </div>
            <pre class="ng-orig-pre">{{ activeReaderPageText }}</pre>
          </div>

          <!-- View C: Editable & Manageable AI Retrieval Chunks -->
          <div v-else class="ng-reader-body">
            <div class="ng-chunks-bar">
              <span class="ng-toolbar-desc">AI 问答会优先引用以下分段，可按需手动增补、微调内容或删除噪音分段。</span>
              <el-button v-if="canManage" size="small" type="primary" @click="openNewChunkModal">+ 新增分段</el-button>
            </div>
            <div v-if="!activePageChunks.length" class="ng-empty" style="padding: 32px 0">当前页暂无检索分段</div>
            <div v-else class="ng-chunk-list">
              <div v-for="ch in activePageChunks" :key="ch.id" class="ng-chunk-card">
                <div class="ng-chunk-head">
                  <div class="ng-chunk-title">
                    <span class="ng-chip ng-mono">#{{ ch.chunk_index + 1 }}</span>
                    <span class="ng-chip" :class="ch.chunk_type === 'table' ? 'ng-chip--blue' : ''">
                      {{ ch.chunk_type === 'table' ? '表格' : '正文' }}
                    </span>
                    <strong>{{ ch.section_path || ch.heading || `第 ${ch.page_no} 页段落` }}</strong>
                    <span v-if="ch.token_count" class="ng-mono" style="font-size: 11px; color: var(--ng-ink-faint)">~{{ ch.token_count }} tok</span>
                    <span v-if="ch.has_embedding" class="ng-chip ng-chip--green">已向量化</span>
                  </div>
                  <div v-if="canManage" class="ng-row-actions">
                    <button class="ng-ghost-btn ng-ghost-btn--bordered" @click="openChunkEditor(ch)">编辑</button>
                    <button class="ng-ghost-btn ng-ghost-btn--danger" @click="deleteChunk(ch)">删除</button>
                  </div>
                </div>
                <div class="ng-chunk-text">{{ ch.content }}</div>
                <div v-if="ch.keywords" class="ng-chunk-kw">关键词：{{ ch.keywords }}</div>
              </div>
            </div>
          </div>
        </section>
      </div>
    </template>

    <!-- ==================== LEVEL 2: KNOWLEDGE BASE WORKSPACE (3 CLEAN TABS) ==================== -->
    <template v-else>
      <div class="ng-drill-shell">
        <div class="ng-drill-crumb">
          <button class="ng-back-link" @click="exitKb">← 知识库列表</button>
          <span class="ng-drill-sep">/</span>
          <div class="ng-row-icon ng-row-icon--dark" style="width: 28px; height: 28px; font-size: 11px">KB</div>
          <el-select :model-value="activeKb.id" size="small" style="width: 240px" @change="switchActiveKb">
            <el-option v-for="k in kbs" :key="k.id" :label="k.name" :value="k.id" />
          </el-select>
          <span class="ng-chip ng-chip--blue">{{ docs.length }} 篇文档 · {{ activeKb.chunk_count || 0 }} 个分段</span>
        </div>
        <div class="ng-actions" v-if="canManage">
          <button class="ng-ghost-btn ng-ghost-btn--danger" @click="deleteKb(activeKb)">删除知识库</button>
        </div>
      </div>

      <div class="ng-tabs">
        <button class="ng-tab" :class="{ active: tab === 'docs' }" @click="tab = 'docs'">
          文档 <span class="ng-tab-count">{{ docs.length }}</span>
        </button>
        <button class="ng-tab" :class="{ active: tab === 'test' }" @click="tab = 'test'">
          命中测试
        </button>
        <button class="ng-tab" :class="{ active: tab === 'settings' }" @click="openKbSettingsTab">
          解析与检索设置
        </button>
      </div>

      <!-- Tab 1: Batch Upload + Async Progress Documents List -->
      <div v-if="tab === 'docs'">
        <div
          v-if="canManage"
          class="ng-batch-drop"
          :class="{ dragover: dragOver }"
          @dragover.prevent="dragOver = true"
          @dragleave.prevent="dragOver = false"
          @drop.prevent="handleBatchDrop"
          @click="$refs.batchFileInput.click()"
        >
          <input
            ref="batchFileInput"
            type="file"
            multiple
            accept=".pdf,.docx,.doc,.pptx,.ppt,.xlsx,.xls,.md,.txt,.csv,.html,.htm"
            style="display: none"
            @change="handleBatchSelect"
          />
          <div class="ng-batch-left">
            <strong>拖拽或点击批量上传文档（后台异步队列解析，不阻塞操作）</strong>
            <span>支持 PDF / Word (.docx/.doc) / PPT (.pptx/.ppt) / Excel (.xlsx/.xls) / HTML / Markdown · 自动去重、还原表格并生成原件页图</span>
          </div>
          <span class="ng-batch-cta">{{ uploadingCount > 0 ? `正在入队 (${uploadingCount})...` : '+ 上传文档' }}</span>
        </div>

        <div class="ng-card">
          <div class="ng-card-head">
            <div class="ng-inline-search">
              <el-icon><Search /></el-icon>
              <input v-model="docSearch" placeholder="筛选文档名称..." />
            </div>
            <div class="ng-actions">
              <span v-if="hasProcessingDocs" class="ng-chip ng-chip--amber">
                <span class="ng-dot amber"></span>后台解析中，自动刷新状态...
              </span>
              <span v-else class="ng-toolbar-desc">点击任意就绪文档可预览原件或微调分段</span>
            </div>
          </div>

          <div v-if="!filteredDocs.length" class="ng-empty">当前知识库暂无文档，请先拖入文件</div>
          <div v-else class="ng-list">
            <div
              v-for="row in filteredDocs"
              :key="row.id"
              class="ng-list-row"
              :class="{ 'ng-clickable-row': row.status === 'ready' }"
              @click="row.status === 'ready' && openReader(row)"
            >
              <div class="ng-row-id">
                <span class="ng-row-icon">{{ extOf(row.filename) }}</span>
                <div class="ng-row-text">
                  <div class="ng-row-title">
                    <span>{{ row.filename }}</span>
                    <span
                      class="ng-chip"
                      :class="row.status === 'ready' ? 'ng-chip--green' : row.status === 'failed' ? 'ng-chip--red' : 'ng-chip--amber'"
                    >
                      <span class="ng-dot" :class="row.status === 'ready' ? 'green' : row.status === 'failed' ? 'red' : 'amber'"></span>
                      {{ statusStageLabel(row) }}
                    </span>
                    <span v-if="row.parse_meta_json?.rendered_pages?.length" class="ng-chip ng-chip--blue">含原件页图</span>
                    <span v-if="row.parse_meta_json?.embedding_status === 'ok'" class="ng-chip ng-chip--green">已向量化</span>
                    <span v-if="row.parse_meta_json?.scanned_pages?.length" class="ng-chip ng-chip--amber">
                      含 {{ row.parse_meta_json.scanned_pages.length }} 页扫描件
                    </span>
                  </div>

                  <!-- Live Progress Bar while processing -->
                  <div v-if="row.status === 'processing'" class="ng-progress-wrap">
                    <div class="ng-progress-track">
                      <div class="ng-progress-fill" :style="{ width: `${Math.max(8, row.parse_progress || 10)}%` }"></div>
                    </div>
                    <span class="ng-mono" style="font-size: 11px; color: var(--ng-ink-muted)">{{ row.parse_progress || 10 }}%</span>
                  </div>

                  <!-- Error detail when failed -->
                  <div v-else-if="row.status === 'failed'" class="ng-row-sub" style="color: #be123c">
                    {{ row.parse_error || '解析过程中发生异常，请重试或检查文件是否加密损坏' }}
                  </div>

                  <!-- Rich metadata when ready -->
                  <div v-else class="ng-row-sub ng-mono">
                    <span>{{ row.page_count }} 页</span>
                    <span>·</span>
                    <span>{{ row.chunk_count || 0 }} 个分段</span>
                    <span>·</span>
                    <span>{{ formatBytes(row.file_size) }}</span>
                    <template v-if="row.parse_meta_json?.duration_ms">
                      <span>·</span>
                      <span>解析 {{ row.parse_meta_json.duration_ms }} ms</span>
                    </template>
                  </div>
                </div>
              </div>

              <div class="ng-row-actions" @click.stop>
                <a
                  v-if="row.has_original_file"
                  class="ng-ghost-btn"
                  :href="downloadDocUrl(row.id)"
                  target="_blank"
                  rel="noopener"
                  style="text-decoration: none"
                >
                  下载原件
                </a>
                <button v-if="row.status === 'ready'" class="ng-ghost-btn ng-ghost-btn--bordered" @click="openReader(row)">查看与分段 →</button>
                <button v-if="canManage && row.status !== 'processing'" class="ng-ghost-btn" :disabled="reindexingId === row.id" @click="reindexDoc(row)">
                  {{ row.status === 'failed' ? '重试解析' : '重新解析' }}
                </button>
                <button v-if="canManage" class="ng-ghost-btn ng-ghost-btn--danger" @click="deleteDoc(row)">删除</button>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- Tab 2: Hybrid Retrieval Hit Test with Transparent RRF Score Breakdown -->
      <div v-else-if="tab === 'test'" class="ng-card">
        <div class="ng-card-head">
          <span class="ng-card-head-title">知识库命中测试</span>
          <span class="ng-toolbar-desc">透明验证 BM25 词法、章节目录与 Embedding 向量三路融合召回效果</span>
        </div>
        <div class="ng-card-body">
          <div class="ng-retrieve-controls">
            <el-input v-model="debugQuery" placeholder="输入测试问题，例如：一线城市差旅住宿报销标准是多少？" style="flex: 1" @keyup.enter="runRetrieve" />
            <el-select v-model="debugMode" style="width: 170px">
              <el-option label="三路混合（推荐）" value="pageindex_hybrid" />
              <el-option label="仅按章节目录" value="tree_only" />
              <el-option label="仅按文本分段" value="chunk_only" />
            </el-select>
            <el-select v-model="debugTopK" style="width: 100px">
              <el-option label="前 4 条" :value="4" />
              <el-option label="前 6 条" :value="6" />
              <el-option label="前 10 条" :value="10" />
            </el-select>
            <el-button type="primary" :loading="retrieving" @click="runRetrieve">测试命中</el-button>
          </div>

          <div v-if="!debugResult" class="ng-empty">
            输入业务问题并点击「测试命中」，即可查看 AI 回答时会参考哪些段落以及各路召回得分。
          </div>

          <div v-else class="ng-hit-result-wrap">
            <div class="ng-outline-hits-bar">
              <span class="ng-chip" :class="debugResult.used_vector ? 'ng-chip--green' : ''">
                {{ debugResult.used_vector ? '已启用：BM25 + 向量 + 目录 RRF 融合' : '当前模式：BM25 + 章节目录 RRF 融合' }}
              </span>
              <template v-if="debugResult.tree_hits?.length">
                <span class="ng-outline-hits-lbl">优先定位章节：</span>
                <span v-for="(n, idx) in debugResult.tree_hits.slice(0, 4)" :key="idx" class="ng-chip">
                  {{ n.title }} · P{{ n.start_page }}
                </span>
              </template>
            </div>

            <div v-if="!debugResult.hits?.length" class="ng-empty">未命中相关段落，建议换个说法或在文档中补充关键词。</div>
            <div v-else class="ng-hits">
              <div v-for="(h, i) in debugResult.hits" :key="i" class="ng-hit-card">
                <div class="ng-hit-head">
                  <div class="ng-hit-title">
                    <span class="ng-hit-num">{{ i + 1 }}</span>
                    <strong>{{ h.filename }}</strong>
                    <span class="ng-chip ng-mono">第 {{ h.page_no }} 页</span>
                    <span v-if="h.chunk_type === 'table'" class="ng-chip ng-chip--blue">表格</span>
                    <span v-if="h.section_path || h.heading" class="ng-toolbar-desc">{{ h.section_path || h.heading }}</span>
                  </div>
                  <div class="ng-score-pills">
                    <span class="ng-chip ng-chip--green ng-mono">综合 {{ h.score }}</span>
                    <span v-if="h.lexical_score" class="ng-chip ng-mono">词法 {{ h.lexical_score }}</span>
                    <span v-if="h.vector_score" class="ng-chip ng-chip--blue ng-mono">向量 {{ h.vector_score }}</span>
                    <span v-if="h.tree_boost" class="ng-chip ng-mono">目录 +{{ h.tree_boost }}</span>
                    <button class="ng-ghost-btn ng-ghost-btn--bordered" @click="jumpToHit(h)">查看原件 →</button>
                  </div>
                </div>
                <div class="ng-hit-body">{{ h.content }}</div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- Tab 3: KB Parsing, Chunking & Retrieval Settings (Vercel/Stripe Split Cards) -->
      <div v-else class="ng-split-stack" style="max-width: 960px">
        <div class="ng-split">
          <div class="ng-split-aside">
            <h3 class="ng-split-title">分段切分策略</h3>
            <p class="ng-split-desc">控制文档拆分为检索分段的方式。开启表格保护后，超长 Excel / Word 表格拆段时会自动重复保留表头。</p>
          </div>
          <div class="ng-card">
            <div class="ng-card-body">
              <el-form label-position="top">
                <el-form-item label="分段模式">
                  <el-select v-model="kbSettingsForm.chunk_config_json.strategy" style="width: 100%" :disabled="!canManage">
                    <el-option label="智能语义分段（推荐 · 按标题与段落边界切分）" value="semantic" />
                    <el-option label="父子分段（小段高精度召回 + 完整章节面包屑）" value="parent_child" />
                    <el-option label="固定长度滑窗切分" value="fixed" />
                  </el-select>
                </el-form-item>
                <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 14px">
                  <el-form-item label="目标分段长度（字符，200–2000）">
                    <el-input-number v-model="kbSettingsForm.chunk_config_json.chunk_size" :min="200" :max="2000" :step="50" style="width: 100%" :disabled="!canManage" />
                  </el-form-item>
                  <el-form-item label="段间重叠长度 Overlap（0–400）">
                    <el-input-number v-model="kbSettingsForm.chunk_config_json.chunk_overlap" :min="0" :max="400" :step="20" style="width: 100%" :disabled="!canManage" />
                  </el-form-item>
                </div>
                <el-form-item style="margin-bottom: 0">
                  <el-checkbox v-model="kbSettingsForm.chunk_config_json.preserve_tables" :disabled="!canManage">
                    保护 Markdown / Word / Excel 表格完整性（跨段自动补齐表头行）
                  </el-checkbox>
                </el-form-item>
              </el-form>
            </div>
          </div>
        </div>

        <div class="ng-split">
          <div class="ng-split-aside">
            <h3 class="ng-split-title">原件渲染与扫描件识别</h3>
            <p class="ng-split-desc">为 PDF / Word / PPT 生成逐页高清原件图用于溯源核对；遇到无文字层扫描件时可调用视觉大模型或外部 OCR（MinerU / Docling）。</p>
          </div>
          <div class="ng-card">
            <div class="ng-card-body">
              <el-form label-position="top">
                <el-form-item>
                  <el-checkbox v-model="kbSettingsForm.chunk_config_json.render_pages" :disabled="!canManage">
                    自动生成逐页原件预览图（支持 PDF / Word / PPT 高清核对）
                  </el-checkbox>
                </el-form-item>
                <el-form-item label="扫描页文字识别模式">
                  <el-select v-model="kbSettingsForm.chunk_config_json.ocr_mode" style="width: 100%" :disabled="!canManage">
                    <el-option label="自动（优先外部 OCR 服务，其次视觉大模型）" value="auto" />
                    <el-option label="仅使用视觉大模型（VLM）" value="vlm" />
                    <el-option label="仅使用外部解析服务" value="external" />
                    <el-option label="关闭扫描识别（仅保留原件页图）" value="off" />
                  </el-select>
                </el-form-item>
                <el-form-item label="外部 OCR / MinerU / Docling 接口 URL（可选）" style="margin-bottom: 0">
                  <el-input
                    v-model="kbSettingsForm.chunk_config_json.external_parser_url"
                    placeholder="例如 http://127.0.0.1:8800/parse-page（接收 JSON image_base64 返回 markdown）"
                    :disabled="!canManage"
                  />
                </el-form-item>
              </el-form>
            </div>
          </div>
        </div>

        <div class="ng-split">
          <div class="ng-split-aside">
            <h3 class="ng-split-title">向量检索模型</h3>
            <p class="ng-split-desc">绑定 Embedding 模型后，新上传或重建索引的文档将自动向量化并参与 BM25 + 向量 + 目录三路 RRF 混合检索。</p>
          </div>
          <div class="ng-card">
            <div class="ng-card-body">
              <el-form label-position="top">
                <el-form-item label="知识库 Embedding 模型" style="margin-bottom: 0">
                  <el-select v-model="kbSettingsForm.embedding_model_id" clearable style="width: 100%" placeholder="默认跟随系统 Embedding 模型（无可用时自动降级词法+目录）" :disabled="!canManage">
                    <el-option v-for="m in embeddingModels" :key="m.id" :label="`${m.name} (${m.model_name})`" :value="m.id" />
                  </el-select>
                </el-form-item>
              </el-form>
            </div>
            <div v-if="canManage" class="ng-card-foot">
              <span>修改分段参数或向量模型后，可点击右侧按钮一键重建本库全部文档索引</span>
              <div class="ng-actions">
                <el-button size="small" :loading="savingKbSettings" @click="saveKbSettings(false)">保存设置</el-button>
                <el-button type="primary" size="small" :loading="savingKbSettings" @click="saveKbSettings(true)">保存并重建全库索引</el-button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </template>

    <!-- New KB Dialog -->
    <el-dialog v-model="kbDialog" title="新建文档知识库" width="460px" append-to-body>
      <el-form :model="newKb" label-position="top">
        <el-form-item label="知识库名称" required><el-input v-model="newKb.name" placeholder="例如：企业制度与运营手册" /></el-form-item>
        <el-form-item label="说明"><el-input v-model="newKb.description" type="textarea" :rows="3" placeholder="简述该知识库存放的文档类型与用途" /></el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="kbDialog = false">取消</el-button>
        <el-button type="primary" @click="createKb">创建</el-button>
      </template>
    </el-dialog>

    <!-- Create / Edit Chunk Dialog -->
    <el-dialog v-model="chunkModal.visible" :title="chunkModal.id ? '编辑检索分段' : '新增检索分段'" width="560px" append-to-body>
      <el-form :model="chunkModal.form" label-position="top">
        <el-form-item label="章节标题"><el-input v-model="chunkModal.form.heading" placeholder="例如：2.2 差旅住宿报销标准" /></el-form-item>
        <el-form-item label="段落正文" required><el-input v-model="chunkModal.form.content" type="textarea" :rows="6" /></el-form-item>
        <el-form-item label="补充关键词（空格分隔，提升召回命中率）"><el-input v-model="chunkModal.form.keywords" /></el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="chunkModal.visible = false">取消</el-button>
        <el-button type="primary" :loading="chunkModal.saving" @click="saveChunkEdit">保存分段</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { useAppStore } from '../stores/app.js';
import { api } from '../api/client.js';

const store = useAppStore();
const canManage = computed(() => store.hasPermission('data_manage'));

const kbs = ref([]);
const kbSearch = ref('');
const activeKb = ref(null);
const docs = ref([]);
const docSearch = ref('');
const tab = ref('docs');
const dragOver = ref(false);
const uploadingCount = ref(0);
const reindexingId = ref('');
const embeddingModels = ref([]);
let pollTimer = null;

const filteredKbs = computed(() => {
  const q = kbSearch.value.trim().toLowerCase();
  if (!q) return kbs.value;
  return kbs.value.filter((k) => [k.name, k.description].some((v) => String(v || '').toLowerCase().includes(q)));
});

const filteredDocs = computed(() => {
  const q = docSearch.value.trim().toLowerCase();
  if (!q) return docs.value;
  return docs.value.filter((d) => String(d.filename || '').toLowerCase().includes(q));
});

const hasProcessingDocs = computed(() => docs.value.some((d) => d.status === 'processing'));

function extOf(filename) {
  return String(filename || '').split('.').pop().slice(0, 4).toUpperCase() || 'DOC';
}

function strategyLabel(s) {
  if (s === 'parent_child') return '父子分段';
  if (s === 'fixed') return '固定滑窗';
  return '智能语义分段';
}

function parserLabel(p) {
  const map = {
    'pdftotext-layout': 'PDF 版面解析',
    'docx-xml-structure': 'Word 结构解析',
    'pptx-slide-structure': 'PPT 幻灯片解析',
    'libreoffice-pdf': 'LibreOffice 转换解析',
    'xlsx-merged-table': 'Excel 表格解析',
    'html-structure': 'HTML 结构解析',
    'markdown-text': 'Markdown 解析',
    'pages-reindex': '文本重建索引',
  };
  return map[p] || p;
}

function statusStageLabel(row) {
  if (row.status === 'ready') return '已就绪';
  if (row.status === 'failed') return '解析失败';
  const stageMap = {
    queued: '排队中',
    extracting: '提取版面',
    rendering: '渲染原件页',
    chunking: '智能分段',
    embedding: '向量索引',
  };
  return stageMap[row.parse_stage] || '解析中';
}

function formatBytes(bytes) {
  const b = Number(bytes || 0);
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
  return `${(b / (1024 * 1024)).toFixed(2)} MB`;
}

function formatTime(ts) {
  if (!ts) return '—';
  return String(ts).replace('T', ' ').slice(0, 16);
}

function downloadDocUrl(docId) {
  const token = encodeURIComponent(store.token || '');
  return `/api/projects/${store.activeProjectId}/documents/${docId}/download?token=${token}`;
}

function pageImageUrl(docId, pageNo) {
  const token = encodeURIComponent(store.token || '');
  return `/api/projects/${store.activeProjectId}/documents/${docId}/pages/${pageNo}/image?token=${token}`;
}

function syncPolling() {
  if (hasProcessingDocs.value && activeKb.value) {
    if (!pollTimer) {
      pollTimer = setInterval(() => {
        if (activeKb.value) loadDocs(activeKb.value.id, true);
      }, 1200);
    }
  } else if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

async function loadKbs() {
  if (!store.activeProjectId) return;
  const [kbList, allModels] = await Promise.all([
    api.get(`/api/projects/${store.activeProjectId}/knowledge-bases`),
    api.get('/api/models').catch(() => []),
  ]);
  kbs.value = kbList || [];
  embeddingModels.value = (allModels || []).filter((m) => m.category === 'embedding');
  if (activeKb.value) {
    const refreshed = kbs.value.find((k) => k.id === activeKb.value.id);
    if (refreshed) {
      activeKb.value = refreshed;
      syncKbSettingsForm(refreshed);
      await loadDocs(refreshed.id);
    } else {
      activeKb.value = null;
      closeReader();
    }
  }
}

async function loadDocs(kbId, quiet = false) {
  const prevProcessing = hasProcessingDocs.value;
  docs.value = await api.get(`/api/projects/${store.activeProjectId}/knowledge-bases/${kbId}/documents`);
  syncPolling();
  if (quiet && prevProcessing && !hasProcessingDocs.value) {
    // Refresh KB aggregate counts once background jobs complete
    kbs.value = await api.get(`/api/projects/${store.activeProjectId}/knowledge-bases`).catch(() => kbs.value);
    const refreshed = kbs.value.find((k) => k.id === kbId);
    if (refreshed) activeKb.value = refreshed;
  }
}

async function enterKb(kb) {
  activeKb.value = kb;
  syncKbSettingsForm(kb);
  closeReader();
  tab.value = 'docs';
  debugResult.value = null;
  await loadDocs(kb.id);
}

function exitKb() {
  activeKb.value = null;
  closeReader();
  syncPolling();
  loadKbs();
}

function switchActiveKb(id) {
  const found = kbs.value.find((k) => k.id === id);
  if (found) enterKb(found);
}

// KB Settings Form
const savingKbSettings = ref(false);
const kbSettingsForm = reactive({
  name: '',
  description: '',
  embedding_model_id: '',
  chunk_config_json: {
    strategy: 'semantic',
    chunk_size: 600,
    chunk_overlap: 80,
    preserve_tables: true,
    render_pages: true,
    ocr_mode: 'auto',
    external_parser_url: '',
  },
});

function syncKbSettingsForm(kb) {
  kbSettingsForm.name = kb?.name || '';
  kbSettingsForm.description = kb?.description || '';
  kbSettingsForm.embedding_model_id = kb?.embedding_model_id || '';
  kbSettingsForm.chunk_config_json = {
    strategy: 'semantic',
    chunk_size: 600,
    chunk_overlap: 80,
    preserve_tables: true,
    render_pages: true,
    ocr_mode: 'auto',
    external_parser_url: '',
    ...(kb?.chunk_config_json || {}),
  };
}

function openKbSettingsTab() {
  if (activeKb.value) syncKbSettingsForm(activeKb.value);
  tab.value = 'settings';
}

async function saveKbSettings(reindexAll) {
  if (!activeKb.value) return;
  savingKbSettings.value = true;
  try {
    const updated = await api.put(`/api/projects/${store.activeProjectId}/knowledge-bases/${activeKb.value.id}`, {
      ...kbSettingsForm,
      reindex_all: Boolean(reindexAll),
    });
    activeKb.value = { ...activeKb.value, ...updated };
    ElMessage.success(reindexAll ? `设置已保存，已将 ${updated.reindex_queued || 0} 篇文档加入重建队列` : '解析与检索设置已保存');
    if (reindexAll) {
      tab.value = 'docs';
      await loadDocs(activeKb.value.id);
    }
  } catch (err) {
    ElMessage.error(err.message);
  } finally {
    savingKbSettings.value = false;
  }
}

const kbDialog = ref(false);
const newKb = reactive({ name: '', description: '' });
async function createKb() {
  if (!newKb.name.trim()) return ElMessage.warning('请填写知识库名称');
  try {
    const created = await api.post(`/api/projects/${store.activeProjectId}/knowledge-bases`, { ...newKb });
    kbDialog.value = false;
    newKb.name = '';
    newKb.description = '';
    ElMessage.success('知识库已创建');
    await loadKbs();
    const found = kbs.value.find((k) => k.id === created.id);
    if (found) await enterKb(found);
  } catch (err) { ElMessage.error(err.message); }
}

async function deleteKb(kb) {
  await api.delete(`/api/projects/${store.activeProjectId}/knowledge-bases/${kb.id}`);
  ElMessage.success('知识库已删除');
  if (activeKb.value?.id === kb.id) activeKb.value = null;
  closeReader();
  syncPolling();
  await loadKbs();
}

async function uploadSingleFile(file, replace = false) {
  const fd = new FormData();
  fd.append('file', file);
  const qs = `async=true${replace ? '&replace=true' : ''}`;
  await api.upload(`/api/projects/${store.activeProjectId}/knowledge-bases/${activeKb.value.id}/documents?${qs}`, fd);
}

async function uploadFiles(fileList) {
  const files = Array.from(fileList || []);
  if (!files.length || !activeKb.value) return;
  uploadingCount.value = files.length;
  let queuedCount = 0;
  for (const file of files) {
    try {
      await uploadSingleFile(file, false);
      queuedCount++;
    } catch (err) {
      if (String(err.message || '').includes('完全一致')) {
        try {
          await ElMessageBox.confirm(`${err.message}\n\n是否覆盖重新解析？`, '检测到重复文档', {
            confirmButtonText: '覆盖重解析',
            cancelButtonText: '跳过',
            type: 'warning',
          });
          await uploadSingleFile(file, true);
          queuedCount++;
        } catch {
          // user skipped duplicate
        }
      } else {
        ElMessage.error(`《${file.name}》上传失败：${err.message}`);
      }
    } finally {
      uploadingCount.value = Math.max(0, uploadingCount.value - 1);
    }
  }
  if (queuedCount > 0) {
    ElMessage.success(`已将 ${queuedCount} 篇文档加入后台解析队列`);
    await loadDocs(activeKb.value.id);
  }
}

function handleBatchSelect(e) {
  uploadFiles(e.target.files);
  e.target.value = '';
}

function handleBatchDrop(e) {
  dragOver.value = false;
  uploadFiles(e.dataTransfer?.files);
}

async function reindexDoc(row) {
  reindexingId.value = row.id;
  try {
    await api.post(`/api/projects/${store.activeProjectId}/documents/${row.id}/reindex?async=true`, {});
    ElMessage.success(`《${row.filename}》已加入重新解析队列`);
    if (reader.docId === row.id) closeReader();
    await loadDocs(activeKb.value.id);
  } catch (err) {
    ElMessage.error(err.message);
  } finally {
    reindexingId.value = '';
  }
}

async function deleteDoc(row) {
  await api.delete(`/api/projects/${store.activeProjectId}/documents/${row.id}`);
  ElMessage.success('文档已删除');
  if (reader.docId === row.id) closeReader();
  await loadKbs();
}

// Level 3: 2-Pane Document Reader (Visual Image + Extracted Text + Chunks)
const reader = reactive({ docId: '', loading: false, doc: null, chunks: [], pageNo: 1, activeNodeId: '', view: 'original', zoom: 100 });

function selectTreeNode(node) {
  reader.activeNodeId = node.node_id;
  reader.pageNo = node.start_page || 1;
}

const activePageObj = computed(() => {
  const pages = reader.doc?.pages_json || [];
  return pages.find((p) => Number(p.page) === Number(reader.pageNo)) || pages[0] || null;
});

const activePageHasImage = computed(() => {
  const rendered = reader.doc?.parse_meta_json?.rendered_pages || [];
  return Boolean(activePageObj.value?.has_image || rendered.includes(Number(reader.pageNo)));
});

const isCurrentPageScanned = computed(() => {
  const scanned = reader.doc?.parse_meta_json?.scanned_pages || [];
  return scanned.includes(Number(reader.pageNo));
});

const activeReaderPageText = computed(() => activePageObj.value?.content || '（空页）');

const activePageChunks = computed(() =>
  reader.chunks.filter((c) => Number(c.page_no) === Number(reader.pageNo)),
);

async function loadReaderDoc(docId, targetPage = 1) {
  if (!docId) return;
  reader.docId = docId;
  reader.loading = true;
  try {
    const [doc, chunks] = await Promise.all([
      api.get(`/api/projects/${store.activeProjectId}/documents/${docId}`),
      api.get(`/api/projects/${store.activeProjectId}/documents/${docId}/chunks`),
    ]);
    reader.doc = doc;
    reader.chunks = chunks || [];
    reader.pageNo = targetPage || 1;
    reader.zoom = 100;
    reader.activeNodeId = doc?.tree_index_json?.[0]?.node_id || '';
    const hasImg = (doc?.parse_meta_json?.rendered_pages || []).includes(Number(reader.pageNo));
    reader.view = hasImg ? 'image' : 'original';
  } finally {
    reader.loading = false;
  }
}

function openReader(row, pageNo = 1) {
  loadReaderDoc(row.id, pageNo);
}

function closeReader() {
  reader.docId = '';
  reader.doc = null;
  reader.chunks = [];
}

function jumpToHit(hit) {
  if (!hit?.document_id) return;
  loadReaderDoc(hit.document_id, hit.page_no || 1);
}

// Chunk Create / Edit / Delete
const chunkModal = reactive({ visible: false, id: '', saving: false, form: { heading: '', content: '', keywords: '' } });

function openNewChunkModal() {
  chunkModal.id = '';
  chunkModal.form = { heading: activePageObj.value?.title || `第 ${reader.pageNo} 页补充分段`, content: '', keywords: '' };
  chunkModal.visible = true;
}

function openChunkEditor(ch) {
  chunkModal.id = ch.id;
  chunkModal.form = { heading: ch.heading || '', content: ch.content || '', keywords: ch.keywords || '' };
  chunkModal.visible = true;
}

async function saveChunkEdit() {
  if (!chunkModal.form.content.trim()) return ElMessage.warning('请填写段落正文');
  chunkModal.saving = true;
  try {
    if (chunkModal.id) {
      await api.put(`/api/projects/${store.activeProjectId}/chunks/${chunkModal.id}`, chunkModal.form);
      ElMessage.success('分段已更新');
    } else {
      await api.post(`/api/projects/${store.activeProjectId}/documents/${reader.docId}/chunks`, {
        ...chunkModal.form,
        page_no: reader.pageNo,
      });
      ElMessage.success('已新增检索分段');
    }
    chunkModal.visible = false;
    await loadReaderDoc(reader.docId, reader.pageNo);
  } catch (err) {
    ElMessage.error(err.message);
  } finally {
    chunkModal.saving = false;
  }
}

async function deleteChunk(ch) {
  await api.delete(`/api/projects/${store.activeProjectId}/chunks/${ch.id}`);
  ElMessage.success('分段已删除');
  await loadReaderDoc(reader.docId, reader.pageNo);
}

// Hit Test
const debugQuery = ref('一线城市普通员工差旅住宿报销标准');
const debugMode = ref('pageindex_hybrid');
const debugTopK = ref(6);
const retrieving = ref(false);
const debugResult = ref(null);

async function runRetrieve() {
  if (!activeKb.value || !debugQuery.value.trim()) return;
  retrieving.value = true;
  try {
    debugResult.value = await api.post(`/api/projects/${store.activeProjectId}/knowledge-bases/${activeKb.value.id}/retrieve`, {
      query: debugQuery.value,
      mode: debugMode.value,
      top_k: debugTopK.value,
    });
  } catch (err) {
    ElMessage.error(err.message);
  } finally {
    retrieving.value = false;
  }
}

onMounted(loadKbs);
onBeforeUnmount(() => {
  if (pollTimer) clearInterval(pollTimer);
});
</script>

<style scoped>
.ng-filter-bar { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 18px; }
.ng-toolbar-desc { font-size: 12.5px; color: var(--ng-ink-muted); }
.ng-drill-sep { color: var(--ng-border-strong); }

.ng-kb-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(360px, 1fr)); gap: 16px; }
.ng-kb-card {
  background: #ffffff;
  border: 1px solid var(--ng-border);
  border-radius: 12px;
  padding: 18px 20px 14px;
  cursor: pointer;
  display: flex;
  flex-direction: column;
  gap: 14px;
  box-shadow: var(--ng-shadow-card);
  transition: border-color 0.14s, box-shadow 0.14s;
}
.ng-kb-card:hover { border-color: var(--ng-border-strong); box-shadow: var(--ng-shadow-hover); }
.ng-kb-card-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
.ng-kb-card-brand { display: flex; align-items: center; gap: 12px; min-width: 0; }
.ng-kb-card-titles { min-width: 0; }
.ng-kb-card-name { font-size: 14.5px; font-weight: 650; color: var(--ng-ink); }
.ng-kb-card-sub { font-size: 12px; color: var(--ng-ink-muted); margin-top: 2px; }
.ng-kb-card-desc { margin: 0; font-size: 12.5px; color: var(--ng-ink-secondary); line-height: 1.55; }

.ng-kb-stats { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; padding: 10px 12px; border-radius: 9px; background: #fafafa; border: 1px solid var(--ng-border-subtle); }
.ng-kb-stat { display: flex; flex-direction: column; gap: 2px; }
.ng-kb-stat-val { font-size: 14px; font-weight: 650; color: var(--ng-ink); font-variant-numeric: tabular-nums; }
.ng-kb-stat-lbl { font-size: 11px; color: var(--ng-ink-muted); }

.ng-kb-card-foot { display: flex; align-items: center; justify-content: space-between; padding-top: 10px; border-top: 1px solid var(--ng-border-subtle); }
.ng-kb-time { font-size: 11.5px; color: var(--ng-ink-faint); }

.ng-batch-drop {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 15px 18px;
  border: 1.5px dashed var(--ng-border-strong);
  border-radius: 12px;
  background: #ffffff;
  cursor: pointer;
  margin-bottom: 16px;
  transition: all 0.14s;
}
.ng-batch-drop:hover, .ng-batch-drop.dragover { border-color: var(--ng-ink); background: #fafafa; }
.ng-batch-left { display: flex; flex-direction: column; gap: 3px; font-size: 13px; }
.ng-batch-left span { font-size: 12px; color: var(--ng-ink-muted); }
.ng-batch-cta { background: var(--ng-ink); color: #ffffff; font-size: 12.5px; font-weight: 500; padding: 7px 14px; border-radius: 8px; white-space: nowrap; }

.ng-clickable-row { cursor: pointer; }

.ng-progress-wrap { display: flex; align-items: center; gap: 10px; margin-top: 6px; max-width: 320px; }
.ng-progress-track { flex: 1; height: 5px; border-radius: 999px; background: #e4e4e7; overflow: hidden; }
.ng-progress-fill { height: 100%; background: var(--ng-ink); border-radius: 999px; transition: width 0.25s ease; }

/* Level 3: 2-Pane Document Reader */
.ng-reader-grid { display: grid; grid-template-columns: 256px minmax(0, 1fr); gap: 16px; align-items: start; }
@media (max-width: 900px) { .ng-reader-grid { grid-template-columns: 1fr; } }

.ng-toc-card { position: sticky; top: 16px; }
.ng-toc-body { padding: 10px; max-height: 640px; overflow-y: auto; }

.ng-tree-root, .ng-tree-child {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  border-radius: 7px;
  cursor: pointer;
  transition: background 0.12s, color 0.12s;
}
.ng-tree-root { padding: 7px 9px; font-size: 12.5px; font-weight: 600; color: var(--ng-ink); }
.ng-tree-children { padding-left: 12px; margin-top: 2px; display: flex; flex-direction: column; gap: 2px; }
.ng-tree-child { padding: 6px 9px; font-size: 12px; color: var(--ng-ink-secondary); }
.ng-tree-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ng-tree-root:hover, .ng-tree-child:hover { background: var(--ng-subtle); color: var(--ng-ink); }
.ng-tree-root.active, .ng-tree-child.active { background: var(--ng-ink); color: #ffffff; }
.ng-tree-range { font-size: 10.5px; opacity: 0.7; flex-shrink: 0; }

.ng-page-nav { display: flex; align-items: center; gap: 10px; }
.ng-zoom-bar { display: inline-flex; align-items: center; gap: 5px; }
.ng-page-pills-inline { display: flex; gap: 4px; flex-wrap: wrap; }
.ng-mini-pg { border: 1px solid var(--ng-border); background: #ffffff; color: var(--ng-ink-muted); font-size: 11px; font-family: ui-monospace, monospace; padding: 2px 7px; border-radius: 5px; cursor: pointer; }
.ng-mini-pg.active { background: var(--ng-ink); border-color: var(--ng-ink); color: #ffffff; }

.ng-reader-body { padding: 24px 28px; min-height: 480px; max-height: 660px; overflow-y: auto; }
.ng-image-stage { background: #f4f4f6; display: flex; justify-content: center; align-items: flex-start; padding: 24px; }
.ng-page-img { max-width: 100%; height: auto; border-radius: 8px; border: 1px solid var(--ng-border); box-shadow: 0 8px 28px rgba(9, 9, 11, 0.1); background: #ffffff; }
.ng-scan-banner { margin-bottom: 14px; padding: 10px 14px; border-radius: 8px; background: #fffbeb; border: 1px solid #fde68a; color: #92400e; font-size: 12.5px; }

.ng-orig-pre { margin: 0; max-width: 760px; white-space: pre-wrap; word-break: break-word; font-family: var(--el-font-family); font-size: 13.5px; line-height: 1.85; color: var(--ng-ink); }

.ng-chunks-bar { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 14px; flex-wrap: wrap; }
.ng-chunk-list { display: flex; flex-direction: column; gap: 12px; }
.ng-chunk-card { border: 1px solid var(--ng-border); border-radius: 10px; padding: 14px 16px; background: #ffffff; }
.ng-chunk-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 8px; flex-wrap: wrap; }
.ng-chunk-title { display: flex; align-items: center; gap: 7px; font-size: 13px; flex-wrap: wrap; }
.ng-chunk-text { font-size: 13px; line-height: 1.72; color: var(--ng-ink-secondary); white-space: pre-wrap; }
.ng-chunk-kw { margin-top: 8px; padding-top: 8px; border-top: 1px dashed var(--ng-border-subtle); font-size: 11.5px; color: var(--ng-ink-faint); }

/* Hit Test */
.ng-retrieve-controls { display: flex; gap: 10px; flex-wrap: wrap; margin-bottom: 18px; }
.ng-hit-result-wrap { display: flex; flex-direction: column; gap: 14px; }
.ng-outline-hits-bar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; padding: 10px 13px; border-radius: 9px; background: #fafafa; border: 1px solid var(--ng-border-subtle); }
.ng-outline-hits-lbl { font-size: 12px; font-weight: 600; color: var(--ng-ink-secondary); }

.ng-hits { display: flex; flex-direction: column; gap: 10px; }
.ng-hit-card { border: 1px solid var(--ng-border); border-radius: 10px; padding: 14px 16px; background: #ffffff; }
.ng-hit-head { display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; margin-bottom: 8px; }
.ng-hit-title { display: flex; align-items: center; gap: 8px; font-size: 13px; flex-wrap: wrap; }
.ng-score-pills { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.ng-hit-num { width: 20px; height: 20px; border-radius: 6px; background: var(--ng-ink); color: #ffffff; font-size: 11px; font-weight: 600; display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; }
.ng-hit-body { font-size: 13px; line-height: 1.7; color: var(--ng-ink-secondary); white-space: pre-wrap; }
</style>
