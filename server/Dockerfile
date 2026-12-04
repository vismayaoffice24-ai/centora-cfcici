FROM node:22-alpine
WORKDIR /app
COPY server ./server
COPY public ./public
WORKDIR /app/server
ENV PORT=3000 DB_PATH=/data/centora.db STATIC_DIR=/app/public
VOLUME /data
EXPOSE 3000
CMD ["node", "server.js"]
