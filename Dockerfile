# syntax=docker/dockerfile:1
FROM oven/bun:1.4.4 AS base
WORKDIR /app

FROM base AS deps
WORKDIR /app
COPY package.json bun.lock ./
COPY bun-patches ./bun-patches
COPY packages/ui/package.json ./packages/ui/
COPY packages/contracts/package.json ./packages/contracts/
COPY packages/web/package.json ./packages/web/
COPY packages/electron/package.json ./packages/electron/
RUN bun install --frozen-lockfile --ignore-scripts

FROM deps AS builder
WORKDIR /app
COPY . .
RUN bun run build:contracts
RUN bun run build:web

FROM oven/bun:1.4.4 AS runtime
WORKDIR /home/pialo

RUN apt-get update && apt-get install -y --no-install-recommends \
  bash \
  bzip2 \
  ca-certificates \
  git \
  less \
  nodejs \
  npm \
  openssh-client \
  python3 \
  && rm -rf /var/lib/apt/lists/*

# Replace the base image's 'bun' user (UID 1000) with 'pialo'
# so mounted volumes with 1000:1000 ownership work correctly.
RUN userdel bun \
  && groupadd -g 1000 pialo \
  && useradd -u 1000 -g 1000 -m -s /bin/bash pialo \
  && chown -R pialo:pialo /home/pialo

# Switch to pialo user
USER pialo

RUN mkdir -p /home/pialo/.local /home/pialo/.config /home/pialo/.pi /home/pialo/.ssh

# cloudflared 2026.3.0 - update digest explicitly when upgrading
COPY --from=cloudflare/cloudflared@sha256:6d91c121b803126f7a5344005d17a9324788fc09d305b6e2560ec6040a7ae283 /usr/local/bin/cloudflared /usr/local/bin/cloudflared

ENV NODE_ENV=production
# The base image ships with the POSIX locale, which makes bash readline treat
# every byte of a multibyte character separately in the built-in terminal.
ENV LANG=C.UTF-8

COPY scripts/docker-entrypoint.sh /home/pialo/pialo-entrypoint.sh
COPY scripts/docker-healthcheck.sh /home/pialo/pialo-healthcheck.sh

COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/packages/web/node_modules ./packages/web/node_modules
COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/packages/contracts/package.json ./packages/contracts/package.json
COPY --from=builder /app/packages/contracts/dist ./packages/contracts/dist
COPY --from=builder /app/packages/web/package.json ./packages/web/package.json
COPY --from=builder /app/packages/web/build ./packages/web/build
COPY --from=builder /app/packages/web/dist ./packages/web/dist

EXPOSE 3100

HEALTHCHECK --interval=30s --timeout=10s --start-period=45s --retries=3 \
  CMD ["sh", "/home/pialo/pialo-healthcheck.sh"]

ENTRYPOINT ["sh", "/home/pialo/pialo-entrypoint.sh"]
