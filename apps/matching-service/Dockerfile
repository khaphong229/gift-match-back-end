FROM node:22-alpine AS builder

WORKDIR /usr/src/app

COPY package*.json ./
RUN npm ci --ignore-scripts

COPY . .
RUN npx nest build matching-service

FROM node:22-alpine AS runner

WORKDIR /usr/src/app
ENV NODE_ENV=production
ENV SERVICE_ENTRY=matching-service

COPY package*.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force

COPY --from=builder /usr/src/app/dist/apps/matching-service ./dist/apps/matching-service

EXPOSE 3003

CMD ["sh", "-c", "node $(find dist/apps/matching-service -name main.js | head -n 1)"]
