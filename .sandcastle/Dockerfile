FROM node:24-bookworm

# PostgreSQL läuft in jedem Container für sich. So teilen sich Agenten weder Datenbank noch Ports.
RUN apt-get update && apt-get install -y git curl jq ripgrep postgresql-common \
  && /usr/share/postgresql-common/pgdg/apt.postgresql.org.sh -y \
  && apt-get install -y postgresql-18 \
  && rm -rf /var/lib/apt/lists/*

RUN npm install -g pnpm@11.5.2

# Systempakete für Chromium
RUN npx -y playwright@1.66.1 install-deps chromium && rm -rf /var/lib/apt/lists/*

# Gleiche UID/GID wie auf dem Rechner; setzt "sandcastle docker build-image".
ARG AGENT_UID=1000
ARG AGENT_GID=1000
RUN groupmod -o -g $AGENT_GID node && usermod -o -u $AGENT_UID -g $AGENT_GID -d /home/agent -m -l agent node
USER ${AGENT_UID}:${AGENT_GID}

RUN curl -fsSL https://claude.ai/install.sh | bash
RUN npx -y playwright@1.66.1 install chromium
RUN /usr/lib/postgresql/18/bin/initdb -D /home/agent/pgdata -U agent --auth=trust --encoding=UTF8

ENV PATH="/home/agent/.local/bin:/usr/lib/postgresql/18/bin:$PATH"
ENV DATABASE_URL="postgres://agent@127.0.0.1:5432/postgres"
# Sonst legt pnpm seinen Speicher in die Arbeitskopie, und der Zweig gilt als nicht sauber.
ENV pnpm_config_store_dir="/home/agent/.pnpm-store"
ENV CI=true

WORKDIR /home/agent
ENTRYPOINT ["sleep", "infinity"]
