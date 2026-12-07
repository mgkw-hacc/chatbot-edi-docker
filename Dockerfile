# ---- フロントエンドのビルド ----
FROM node:22-alpine AS web
WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web/ ./
RUN npm run build

# ---- 実行用イメージ ----
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY server/package.json server/package-lock.json ./
RUN npm ci --omit=dev
COPY server/index.js ./
COPY --from=web /web/dist ./public
ENV PORT=3000
EXPOSE 3000
CMD ["node", "index.js"]
