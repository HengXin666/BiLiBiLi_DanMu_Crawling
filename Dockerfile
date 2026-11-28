# syntax=docker/dockerfile:1
# 一体化镜像: 后端 + 前端配置页面, 单端口, 运行时只有 node + 两个打包好的文件.
FROM node:24-alpine AS build
WORKDIR /src
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages ./packages
COPY apps ./apps
RUN pnpm install --frozen-lockfile
RUN pnpm --filter @bdc/web build && pnpm --filter @bdc/server build

FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production \
    PORT=28299 \
    BDC_DATA=/data \
    BDC_WEB_DIR=/app/web \
    TZ=Asia/Shanghai
COPY --from=build /src/apps/server/dist/server.js ./server.js
COPY --from=build /src/apps/web/dist ./web
VOLUME ["/data"]
EXPOSE 28299
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- http://127.0.0.1:28299/api/health || exit 1
CMD ["node", "--disable-warning=ExperimentalWarning", "server.js"]
