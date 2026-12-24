FROM node:24-bookworm-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run sandbox && mkdir -p .data && chown node:node .data
ENV NODE_ENV=production
USER node
CMD ["node", "--import", "tsx", "server.ts"]
