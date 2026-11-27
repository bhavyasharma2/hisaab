FROM node:20-alpine

WORKDIR /app

# No npm dependencies: the app uses only Node's built-in modules.
COPY package.json ./
COPY server.js ./
COPY src ./src
COPY public ./public
COPY data ./data

ENV NODE_ENV=production \
    PORT=3000 \
    HOST=0.0.0.0

EXPOSE 3000

USER node

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1

CMD ["node", "server.js"]
