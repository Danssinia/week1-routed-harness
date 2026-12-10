# Pinned Pi (trp-pi:1.7.0, @earendil-works/pi-coding-agent 1.7.0) with the routing plugin installed where Pi
# auto-discovers global extensions (~/.pi/agent/extensions/<name>/index.ts). Build context: plugin/routed/ only.
ARG BASE=trp-pi:1.7.0
FROM ${BASE}
COPY --chown=node:node . /home/node/.pi/agent/extensions/routed
ENV ROUTER_TRACE_DIR=/workspace/.routed-traces
