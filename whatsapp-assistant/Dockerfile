FROM node:22-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY src ./src
COPY tsconfig.json ./
ENV NODE_ENV=production DB_PATH=/data/assistant.db
VOLUME ["/data"]
EXPOSE 3000
CMD ["npx", "tsx", "src/server.ts"]
