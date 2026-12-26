FROM node:22-bookworm-slim AS base
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg git ca-certificates curl fonts-liberation \
    libnss3 libdbus-1-3 libatk1.0-0 libatk-bridge2.0-0 libgbm1 libasound2 libxrandr2 libxkbcommon0 libxfixes3 libxcomposite1 libxdamage1 libpango-1.0-0 libcairo2 libcups2 \
  && rm -rf /var/lib/apt/lists/*

FROM base
# Runs as the image's unprivileged node user (uid 1000), which is also what Hugging Face Spaces use.
RUN mkdir -p /app /data && chown node:node /app /data
WORKDIR /app
USER node
COPY --chown=node:node package*.json ./
RUN npm ci
# Part of the image, so the first render doesn't wait for a download.
RUN node -e "import('@remotion/renderer').then((r) => r.ensureBrowser())"
COPY --chown=node:node . .
RUN npm run build && npx tsx server/bundle.ts /app/remotion-bundle
# Needs at least 4 GB of memory: a render peaked at 2.6 GB in testing, and 2 GB ran out.
ENV PORT=4300 DATA_DIR=/data REMOTION_BUNDLE=/app/remotion-bundle REQUIRE_PASSWORD=1 RENDER_CONCURRENCY=1 OCR_WORKERS=1 VIDEO_CACHE_MB=128
EXPOSE 4300
CMD ["npm", "start"]
