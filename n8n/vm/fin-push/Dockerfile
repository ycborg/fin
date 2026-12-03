FROM node:22-alpine
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund
COPY server.js ./
# Legível pelo usuário node, seja qual for a permissão dos arquivos na máquina que fez a cópia
RUN chmod -R a+rX /app
USER node
CMD ["node", "server.js"]
