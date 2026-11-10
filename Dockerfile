FROM node:22-alpine

WORKDIR /usr/src/app

COPY package*.json ./
RUN npm install

COPY . .
RUN if [ ! -f .env ]; then cp env-example-relational .env; fi
RUN npm run build

ARG APP_NAME=api-gateway
ENV SERVICE_ENTRY=${APP_NAME}

CMD ["sh", "-c", "node $(find dist/apps/${SERVICE_ENTRY} -name main.js | head -n 1)"]
