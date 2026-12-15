# NeiGong-Data Production Dockerfile (Node 22 + LibreOffice + Poppler PDF/Image Tools)
FROM node:22-bookworm-slim AS web-builder
WORKDIR /app
COPY package.json package-lock.json* pnpm-lock.yaml* ./
COPY webui/package.json ./webui/
RUN npm install --no-audit --no-fund && (cd webui && npm install --no-audit --no-fund)
COPY webui ./webui
RUN cd webui && npx vite build

FROM node:22-bookworm-slim
RUN apt-get update \
  && apt-get install -y --no-install-recommends \
       poppler-utils \
       libreoffice-writer \
       libreoffice-impress \
       fonts-noto-cjk \
       ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund
COPY src ./src
COPY scripts ./scripts
COPY --from=web-builder /app/webui/dist ./webui/dist

ENV NODE_ENV=production \
    NEIGONG_HOST=0.0.0.0 \
    NEIGONG_PORT=8094 \
    NEIGONG_STORAGE_DIR=/data/uploads

RUN mkdir -p /data/uploads
EXPOSE 8094

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:8094/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "src/server/cli.js"]
