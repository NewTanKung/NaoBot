FROM node:22-bookworm-slim AS build
WORKDIR /app/web
COPY web/package*.json ./
RUN npm ci
COPY web/ ./
RUN npm run build
WORKDIR /app/bot
COPY bot/package*.json ./
RUN npm ci
COPY bot/ ./
RUN npm run build && npm prune --omit=dev

FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg git python3 curl ca-certificates && rm -rf /var/lib/apt/lists/* \
  && curl -L https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp -o /usr/local/bin/yt-dlp \
  && chmod a+rx /usr/local/bin/yt-dlp
WORKDIR /app/bot
COPY --from=build /app/bot/dist ./dist
COPY --from=build /app/bot/node_modules ./node_modules
COPY --from=build /app/bot/package*.json ./
COPY --from=build /app/web/dist /app/web/dist
COPY config /app/config
CMD ["npm", "start"]
