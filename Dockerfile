# --- compilación ---
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
# --ignore-scripts: la librería de base de datos ya trae sus binarios, no hay que compilar nada
RUN npm ci --omit=dev --ignore-scripts

# --- imagen final ---
FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production \
    PORT=3000 \
    DATA_DIR=/data
COPY --from=build /app/node_modules ./node_modules
COPY package.json server.js db.js rules.js notify.js backup.js ./
COPY index.html admin.html style.css common.js client.js admin.js ./
# Se ejecuta como administrador (root) a propósito: Render monta el disco permanente con permisos de root
# y, si la app corriera como usuario normal, no podría escribir en él y se caería al arrancar.
RUN mkdir -p /data
VOLUME ["/data"]
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server.js"]
