FROM node:22-alpine AS builder

WORKDIR /usr/src/app

COPY package*.json ./
RUN npm ci --ignore-scripts

COPY . .
RUN npx nest build user-service

FROM node:22-alpine AS runner

WORKDIR /usr/src/app
ENV NODE_ENV=production
ENV SERVICE_ENTRY=user-service

COPY package*.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force

COPY --from=builder /usr/src/app/dist/apps/user-service ./dist/apps/user-service

EXPOSE 3001

CMD ["sh", "-c", "node $(find dist/apps/user-service -name main.js | head -n 1)"]
