FROM node:22-alpine AS builder

WORKDIR /usr/src/app

COPY package*.json ./
RUN npm ci --ignore-scripts

COPY . .
RUN npx nest build billing-service

FROM node:22-alpine AS runner

WORKDIR /usr/src/app
ENV NODE_ENV=production
ENV SERVICE_ENTRY=billing-service

COPY package*.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force

COPY --from=builder /usr/src/app/dist/apps/billing-service ./dist/apps/billing-service

EXPOSE 3005

CMD ["sh", "-c", "node $(find dist/apps/billing-service -name main.js | head -n 1)"]
