# ---------- admin build ----------
FROM node:22-alpine AS admin
WORKDIR /build/admin
COPY apps/family-schedule-admin/package*.json ./
RUN npm ci --no-audit --no-fund
COPY apps/family-schedule-admin/ ./
RUN npm run build

# ---------- backend build ----------
FROM node:22-alpine AS backend
WORKDIR /build/bot
COPY apps/family-schedule-bot/package*.json ./
RUN npm ci --no-audit --no-fund
COPY apps/family-schedule-bot/ ./
RUN npm run build && npm prune --omit=dev

# ---------- runtime ----------
FROM node:22-alpine
RUN apk add --no-cache ca-certificates curl \
    && mkdir -p /etc/ssl/mincifry \
    && curl -fsSL https://gu-st.ru/content/Other/doc/russian_trusted_root_ca.cer -o /etc/ssl/mincifry/russian_trusted_root_ca.pem \
    && printf '\n' >> /etc/ssl/mincifry/russian_trusted_root_ca.pem \
    && curl -fsSL https://gu-st.ru/content/Other/doc/russian_trusted_sub_ca.cer >> /etc/ssl/mincifry/russian_trusted_root_ca.pem
# platform-api2.max.ru подписан корнем Минцифры — доверяем ему через NODE_EXTRA_CA_CERTS.
# Проверка TLS нигде не отключается (конституция, принцип IV).
ENV NODE_EXTRA_CA_CERTS=/etc/ssl/mincifry/russian_trusted_root_ca.pem

WORKDIR /app
COPY --from=backend /build/bot/node_modules ./node_modules
COPY --from=backend /build/bot/dist ./dist
COPY apps/family-schedule-bot/migrations ./migrations
COPY apps/family-schedule-bot/seeds ./seeds
COPY --from=admin /build/admin/dist ./admin-dist

ENV NODE_ENV=production \
    ADMIN_DIST=/app/admin-dist \
    DATABASE_PATH=/data/family-schedule.db \
    PORT=3000
VOLUME /data
EXPOSE 3000
CMD ["node", "dist/index.js"]
