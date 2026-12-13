FROM node:20-slim

RUN apt-get update && apt-get install -y \
    ca-certificates \
    fonts-liberation \
    libasound2 \
    libatk-bridge2.0-0 \
    libatk1.0-0 \
    libcups2 \
    libdbus-1-3 \
    libdrm2 \
    libgbm1 \
    libgtk-3-0 \
    libnss3 \
    libx11-xcb1 \
    libxcomposite1 \
    libxdamage1 \
    libxrandr2 \
    xdg-utils \
    wget \
    libxshmfence1 \
    libglu1-mesa \
    tini \
    --no-install-recommends \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /usr/src/app
COPY package*.json ./
RUN npm install

COPY . .

ARG PORT
ENV PORT=${PORT}

EXPOSE ${PORT}

# tini as PID 1 reaps the helper processes Chrome leaves behind when a browser
# is closed or crashes. Without it they pile up as zombies until the container
# hits its process limit and Chrome can no longer start (posix_spawn EAGAIN).
# On Railway the service start command replaces ENTRYPOINT, so it must be
# "/usr/bin/tini -- node server.js" there too.
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "server.js"]
