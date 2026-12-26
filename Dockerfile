FROM node:22-bookworm-slim AS base
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg git ca-certificates curl fonts-liberation \
    libnss3 libdbus-1-3 libatk1.0-0 libatk-bridge2.0-0 libgbm1 libasound2 libxrandr2 libxkbcommon0 libxfixes3 libxcomposite1 libxdamage1 libpango-1.0-0 libcairo2 libcups2 \
  && rm -rf /var/lib/apt/lists/*

FROM base
WORKDIR /app
COPY package*.json ./
RUN npm ci
# Part of the image, so the first render doesn't wait for a download.
RUN node -e "import('@remotion/renderer').then((r) => r.ensureBrowser())"
COPY . .
RUN npm run build
# Sized for 2 GB of memory. Raise them together with the server.
ENV PORT=4300 REQUIRE_PASSWORD=1 RENDER_CONCURRENCY=1 OCR_WORKERS=1 VIDEO_CACHE_MB=128
EXPOSE 4300
CMD ["npm", "start"]
