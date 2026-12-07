FROM node:22-alpine
WORKDIR /app
RUN npm init -y >/dev/null 2>&1 && npm install ws
COPY server.mjs ./server.mjs
ENV PORT=8787
EXPOSE 8787
CMD ["node", "server.mjs"]
