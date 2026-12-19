FROM node:22-alpine
WORKDIR /app
RUN npm init -y >/dev/null 2>&1 && npm pkg set type=module && npm install --omit=dev ws mongodb
COPY server.mjs ./server.mjs
ENV PORT=8787
ENV AIRLINK_TUNNEL=off
EXPOSE 8787
CMD ["node", "server.mjs"]
