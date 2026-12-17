FROM node:22-alpine AS builder

WORKDIR /usr/src/app

COPY package*.json ./
RUN npm ci --ignore-scripts

COPY . .
RUN npx nest build reminder-service

FROM node:22-alpine AS runner

WORKDIR /usr/src/app
ENV NODE_ENV=production
ENV SERVICE_ENTRY=reminder-service

COPY package*.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force

COPY --from=builder /usr/src/app/dist/apps/reminder-service ./dist/apps/reminder-service

EXPOSE 3004

CMD ["sh", "-c", "node $(find dist/apps/reminder-service -name main.js | head -n 1)"]
