# Pi coding agent sandbox. Pi has no permission prompts: run it ONLY in this container.
FROM node:22-bookworm-slim

ARG PI_VERSION=1.7.0
RUN apt-get update \
 && apt-get install -y --no-install-recommends git ca-certificates ripgrep \
 && rm -rf /var/lib/apt/lists/* \
 && npm install -g --ignore-scripts @earendil-works/pi-coding-agent@${PI_VERSION} \
 && npm cache clean --force

# Unprivileged user (uid 1000 from the base image); only /workspace is writable project space.
USER node
WORKDIR /workspace
ENTRYPOINT ["pi"]
