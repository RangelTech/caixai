# Gerador de horário do Gesthor (spec 91 §4): serviço interno, só a API chama (rede internal).
FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt && useradd -r -u 10001 horario
COPY horario ./horario
USER horario
EXPOSE 8090
HEALTHCHECK --interval=30s --timeout=5s CMD python -c "import urllib.request;urllib.request.urlopen('http://127.0.0.1:8090/saude',timeout=3)"
CMD ["python", "-m", "horario.servidor"]
