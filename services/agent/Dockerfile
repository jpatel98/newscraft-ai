# Always-on NewsCraft research worker. Build from this directory. Configuration
# and credentials come only from the host's environment, never from the image.
FROM python:3.11-slim-bookworm
RUN pip install --no-cache-dir uv==0.9.30
WORKDIR /app
COPY pyproject.toml uv.lock README.md ./
COPY src ./src
ENV UV_PROJECT_ENVIRONMENT=/opt/venv UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy
RUN uv sync --locked --no-dev --no-editable --no-python-downloads \
  && useradd --create-home --uid 10001 newscraft \
  && install -d -m 0700 -o newscraft -g newscraft /var/lib/newscraft-agent
USER newscraft
ENV PYTHONUNBUFFERED=1 \
    NEWSCRAFT_AGENT_HOST=0.0.0.0 \
    NEWSCRAFT_AGENT_PORT=8000 \
    NEWSCRAFT_AGENT_STATE_HOME=/var/lib/newscraft-agent/state \
    NEWSCRAFT_AGENT_WORKSPACE=/var/lib/newscraft-agent/workspace
EXPOSE 8000
CMD ["/opt/venv/bin/newscraft-agent"]
