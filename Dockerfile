FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg chromium python3 python3-venv curl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY server/requirements.txt server/
RUN python3 -m venv .venv && .venv/bin/pip install --no-cache-dir -r server/requirements.txt
COPY . .
RUN npm run build && mkdir -p /data && chown node /data
ENV NODE_ENV=production DATA_DIR=/data CHROME_PATH=/usr/bin/chromium WHISPER_MODEL=/data/models/small.en
USER node
EXPOSE 3000
HEALTHCHECK --start-period=60s CMD curl -fsS http://localhost:3000/healthz || exit 1
CMD ["npm", "start"]
