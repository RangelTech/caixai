# Executor do agente de IA do Gesthor (spec 86 §8): Node + harness Claude Code (versão fixa) + Python com as bibliotecas de
# dados mais usadas (planilha, PDF, gráfico, previsão). Tem internet: se faltar alguma, o agente instala (pip --user).
# Roda como root só para criar um usuário Unix por empresa; cada tarefa roda com o uid da empresa.
FROM node:22-slim
RUN apt-get update && apt-get install -y --no-install-recommends \
      python3 python3-pip python3-openpyxl python3-pandas python3-numpy python3-matplotlib python3-reportlab \
      python3-statsmodels python3-sklearn python3-xlrd python3-requests python3-bs4 \
      fonts-dejavu-core ca-certificates curl tini \
 && pip install --no-cache-dir --break-system-packages pdfplumber \
 && rm -rf /var/lib/apt/lists/*
ARG CLAUDE_CODE_VERSAO=2.1.334
RUN npm install -g @anthropic-ai/claude-code@${CLAUDE_CODE_VERSAO} --no-audit --no-fund && npm cache clean --force
WORKDIR /app
COPY servidor.mjs /app/servidor.mjs
COPY guia /app/guia
COPY skills /app/skills
RUN chmod -R a+rX /app
ENV NODE_ENV=production AGENTE_DADOS=/dados AGENTE_GUIA=/app/guia DISABLE_AUTOUPDATER=1 DISABLE_TELEMETRY=1
EXPOSE 8095
HEALTHCHECK --interval=20s --timeout=5s --retries=3 CMD node -e "fetch('http://127.0.0.1:8095/saude').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "/app/servidor.mjs"]
