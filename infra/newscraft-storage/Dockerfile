FROM node:22-alpine

ENV NODE_ENV=production
WORKDIR /app
COPY server.mjs entrypoint.sh ./

RUN addgroup -S newscraft && adduser -S -G newscraft newscraft \
  && chown newscraft:newscraft /app/server.mjs \
  && chmod 0444 /app/server.mjs \
  && chmod 0555 /app/entrypoint.sh \
  && mkdir -p /srv/newscraft-storage \
  && chown -R newscraft:newscraft /srv/newscraft-storage

EXPOSE 9100
CMD ["/app/entrypoint.sh"]
