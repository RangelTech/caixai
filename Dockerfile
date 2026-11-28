# Nuvem do Caixaí: API (Hono) + telas web. Banco: Postgres (PG_URL). Porta 8080, saúde em /v1/saude.
FROM node:22-bookworm-slim AS build
RUN corepack enable
WORKDIR /app
COPY . .
RUN pnpm install --frozen-lockfile \
 && pnpm --filter "./packages/*" --filter @caixai/api --filter @caixai/web run build \
 && rm -rf apps/desktop apps/local infra

FROM node:22-bookworm-slim
ENV NODE_ENV=production CAIXAI_PORTA=8080 CAIXAI_WEB=/app/apps/web/dist CAIXAI_AMBIENTE=producao
WORKDIR /app
COPY --from=build /app /app
RUN useradd -r -u 10001 caixai && chown -R caixai /app
USER caixai
EXPOSE 8080
HEALTHCHECK --interval=15s --timeout=5s --retries=5 CMD node -e "fetch('http://127.0.0.1:8080/v1/saude').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
WORKDIR /app/apps/api
CMD ["node", "dist/main.js"]
