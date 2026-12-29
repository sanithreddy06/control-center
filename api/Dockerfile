FROM node:24-bookworm-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY *.mjs centra.js ./
USER node
EXPOSE 4000
CMD ["node","server.mjs"]
