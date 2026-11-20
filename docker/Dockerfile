FROM node:22-bookworm-slim

RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates ffmpeg openssl \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /opt/novastream
ENV PRISMA_SKIP_POSTINSTALL_GENERATE=true CHECKPOINT_DISABLE=1
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund --cache /opt/novastream/.npm-cache
COPY . .
RUN npm run db:generate && npm run build \
 && mkdir -p /opt/novastream/data /media/library \
 && chown -R node:node /opt/novastream/data
USER node
ENV NODE_ENV=production HOST=0.0.0.0 PORT=4328
EXPOSE 4328
CMD ["sh", "-c", "npm run db:migrate && exec npm start"]
