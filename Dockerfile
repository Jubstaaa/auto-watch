# syntax=docker/dockerfile:1
FROM oven/bun:1.4.5-alpine@sha256:da816670775f4c2b4e990b6b1847cf5540dcdc721a42033dd331ce7a88ba6a3b AS bun

FROM node:26-alpine@sha256:454d0b047f8c94058fee4e5c4c05c6ff84eb61989321c334cbb6f343f295a9eb AS dev
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
RUN apk add --no-cache git \
    && ln -s bun /usr/local/bin/bunx \
    && git config --system safe.directory /app \
    && install -d -o node -g node /app/node_modules
WORKDIR /app
USER node
# The node_modules volume goes stale when the lockfile changes, so every start reinstalls; a no-op install takes milliseconds.
ENTRYPOINT ["sh", "-c", "bun install --frozen-lockfile && exec \"$@\"", "--"]
CMD ["bun", "run", "dev"]
