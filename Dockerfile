FROM node:22-alpine AS deps
WORKDIR /app

COPY package.json package-lock.json* ./
RUN if [ -f package-lock.json ]; then npm ci --omit=dev; else npm install --omit=dev; fi && npm cache clean --force

FROM node:22-alpine
WORKDIR /app

ENV NODE_ENV=production \
    PORT=9090 \
    TZ=Asia/Jakarta

RUN apk add --no-cache tzdata

COPY --from=deps --chown=node:node /app/node_modules ./node_modules
COPY --chown=node:node package.json ./
COPY --chown=node:node src ./src

USER node
EXPOSE 9090

CMD ["node", "src/api.js"]
