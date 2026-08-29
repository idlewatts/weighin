# WeighIn has no npm dependencies, so there is no install step and no build stage.
# node:sqlite (built in from Node 22.5) needs a reasonably current Node.
FROM node:24-alpine

WORKDIR /app

# Application code only. Data lives on a volume, never in the image.
COPY package.json server.js db.js metrics.js ./
COPY public ./public

# The database directory is the one writable path the app needs.
RUN mkdir -p /data && chown -R node:node /data

ENV WEIGHIN_DATA=/data
ENV NODE_ENV=production

# Never run as root.
USER node

EXPOSE 8080

# --trust-proxy is correct here because the container is only ever reached through
# cloudflared or Nginx Proxy Manager, both of which set the forwarded headers.
# Drop it if you ever publish this container directly to a network.
CMD ["node", "server.js", "--host=0.0.0.0", "--trust-proxy"]
