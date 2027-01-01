# Baut App, Server und Sicherung. Der Kontext ist die ganze Arbeitskopie, siehe compose.yaml.
FROM node:24-bookworm-slim AS quellen
RUN npm install --global pnpm@11.5.2
WORKDIR /app
COPY . .

FROM quellen AS app-bau
RUN pnpm install --frozen-lockfile --filter '@cdp/web...'
# Ohne Angabe zeigt die App keine Version. Git gibt es hier nicht.
ARG APP_VERSION
RUN pnpm --filter @cdp/web build

FROM quellen AS server-bau
RUN pnpm install --frozen-lockfile --prod --filter-prod '@cdp/server...'

FROM caddy:2-alpine AS app
COPY packages/betrieb/Caddyfile /etc/caddy/Caddyfile
COPY --from=app-bau /app/apps/web/dist /srv

FROM node:24-bookworm-slim AS server
ENV NODE_ENV=production
COPY --from=server-bau /app /app
RUN mkdir /dateien && chown node:node /dateien
USER node
WORKDIR /app/apps/server
# Zum Schluss, denn das ändert sich mit jedem Commit.
ARG FASSUNG=unbekannt
ENV FASSUNG=$FASSUNG
CMD ["node", "src/main.ts"]

# pg_dump muss zur Datenbank passen, deshalb dasselbe Image.
FROM postgres:18 AS sicherung
COPY packages/betrieb/skripte /usr/local/bin/
# Gehört wie im Server dem Benutzer node: Der erste Container legt damit das Volume an.
RUN mkdir /dateien && chown 1000:1000 /dateien
# Das Image von PostgreSQL gibt SIGINT vor. Darauf reagiert bash erst, wenn `sleep` fertig ist, und
# Docker bricht den Container nach zehn Sekunden hart ab.
STOPSIGNAL SIGTERM
ENTRYPOINT []
CMD ["bash", "-c", "while :; do taeglich || echo 'Sichern gescheitert, nächster Versuch in zehn Minuten' >&2; sleep 600; done"]
