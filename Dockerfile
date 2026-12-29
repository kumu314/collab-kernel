FROM node:24-alpine
WORKDIR /app
COPY package.json policy.json core.mjs cli.mjs mcp.mjs tools.mjs pgwire.mjs pgstore.mjs pgworker.mjs blobs.mjs worker.mjs gateway.mjs control.mjs control-web.mjs ./
COPY scripts ./scripts
COPY tests ./tests
COPY sdk ./sdk
RUN node --check core.mjs && node --check cli.mjs && node --check mcp.mjs && node --check tools.mjs
ENV COLLAB_HOME=/app COLLAB_ACTOR=agent COLLAB_TENANT=default
VOLUME ["/app/data", "/app/keys"]
EXPOSE 4321
HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD node -e "fetch('http://127.0.0.1:4321/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "cli.mjs", "serve", "--port", "4321", "--host", "0.0.0.0", "--watch-legacy", "off"]
