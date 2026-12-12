#!/usr/bin/env bash
# =============================================================================
# deploy_sigav.sh — Deploy automático do Controle Share Videos (single-host)
# =============================================================================
# Executado NO HOST de produção via SSH pelo GitHub Actions (job `deploy` do
# .github/workflows/ci.yml). Faz: git fetch → backup pré-deploy → checkout do
# ref alvo → docker compose pull (imagens do GHCR) ou build → up -d →
# healthcheck → rollback em falha.
#
# Uso (no host) — deploy da última main com backup pré-deploy:
#   cd /opt/controle-share-videos-v1.0 && ./scripts/deploy/deploy_sigav.sh
#
# Modos de deploy:
#   image (default) — baixa as imagens publicadas pelo CI no GHCR
#                    (`docker compose pull`): o host NÃO compila nada. É o modo
#                    usado pelo workflow (DEPLOY_MODE=image). Se o pull falhar
#                    (imagem ainda não publicada, rede, credencial), o script
#                    cai automaticamente no modo build.
#   build           — compila as imagens no host (`docker compose build`):
#                    caminho antigo, lento; útil quando o GHCR está indisponível.
#
# Sobrescrevendo os padrões (opcional):
#   TARGET_REF=<sha|tag|branch> \
#   APP_DIR=/opt/controle-share-videos-v1.0 \
#   COMPOSE_FILE=docker-compose.prod.yml \
#   RUN_BACKUP=0 \
#   IMAGE_CLEANUP=0 \
#   DEPLOY_MODE=build \
#   HEALTH_TIMEOUT=600 \
#   ./scripts/deploy/deploy_sigav.sh
#
# Variáveis:
#   TARGET_REF   ref a deployar (default: origin/main — sempre atualizado via fetch).
#   APP_DIR      diretório do repo no host (default /opt/controle-share-videos-v1.0).
#   COMPOSE_FILE  compose de produção (default docker-compose.prod.yml).
#   COMPOSE_FILES lista separada por espaço para múltiplos overlays, ex.:
#     "docker-compose.prod.yml docker-compose.lan-prod.yml"
#   RUN_BACKUP   1 para executar scripts/backup.sh antes do deploy (default 1).
#                Em produção exige GPG_RECIPIENT no ambiente do usuário de deploy.
#   IMAGE_CLEANUP 1 (default) apaga as imagens antigas de
#                sigav-{backend,frontend} após um deploy bem-sucedido, mantendo
#                a atual e a anterior (rollback); 0 desativa a limpeza.
#   DEPLOY_MODE  image (default) ou build — ver "Modos de deploy" acima.
#   SIGAV_IMAGE_PREFIX  prefixo das imagens GHCR
#                (default ghcr.io/defesatecnologia-lang/sigav; forks sobrescrevem).
#   SIGAV_IMAGE_TAG     tag das imagens; default = SHA completo do commit alvo
#                (imutável: deploy e rollback sempre apontam para um commit).
#   GHCR_USER/GHCR_TOKEN  credenciais de pull no ghcr.io (opcional). O repo é
#                público — sem elas o pull funciona; só são necessárias se o
#                repositório/pacotes um dia ficarem privados. Coloque-as em
#                /etc/default/sigav-deploy (ou no ambiente) e o script faz
#                login/logout no registry.
#   DEPLOY_CONFIG_FILE  arquivo opcional com VAR=valor (default
#                /etc/default/sigav-deploy) carregado antes dos defaults;
#                variáveis já presentes no ambiente têm precedência.
#   BACKUP_DIR   destino do backup (repassado ao backup.sh).
#   DEPLOY_USER  dono do deploy (default "deploy"; usado p/ ownership de git).
#   HEALTH_TIMEOUT/HEALTH_RETRIES/HEALTH_INTERVAL
#                espera máxima pelo backend saudável após `up -d` (default:
#                600s no total; HEALTH_RETRIES sobrescreve o número de
#                tentativas, HEALTH_INTERVAL o intervalo entre elas — 5s).
#
# Código de saída: 0 = sucesso; 1 = falha sem rollback possível; 2 = rollback
# executado (deploy falhou, serviço voltou à versão anterior).
# =============================================================================
set -euo pipefail

# Configuração persistente do host, ex. /etc/default/sigav-deploy contendo:
#   GPG_RECIPIENT=chave-ou-email
#   BACKUP_DIR=/opt/app/backups
# O ambiente (exportado pelo CI ou pelo usuário) tem precedência sobre o arquivo.
DEPLOY_CONFIG_FILE="${DEPLOY_CONFIG_FILE:-/etc/default/sigav-deploy}"
if [ -r "${DEPLOY_CONFIG_FILE}" ]; then
  while IFS='=' read -r key value; do
    [[ "${key}" =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]] || continue
    # Aceita COMPOSE_FILES="a b" (aspas do arquivo .env não devem chegar ao compose).
    case "${value}" in
      \"*\") value="${value:1:${#value}-2}" ;;
      \'*\') value="${value:1:${#value}-2}" ;;
    esac
    if [ -z "${!key+x}" ]; then
      export "${key}=${value}"
    fi
  done < "${DEPLOY_CONFIG_FILE}"
fi

TARGET_REF="${TARGET_REF:-origin/main}"
APP_DIR="${APP_DIR:-/opt/controle-share-videos-v1.0}"
COMPOSE_FILE="${COMPOSE_FILE:-docker-compose.prod.yml}"
# COMPOSE_FILES aceita múltiplos arquivos (ex.: produção + overlay LAN).
# COMPOSE_FILE continua funcionando para compatibilidade com o CI atual.
COMPOSE_FILES="${COMPOSE_FILES:-${COMPOSE_FILE}}"
RUN_BACKUP="${RUN_BACKUP:-1}"
IMAGE_CLEANUP="${IMAGE_CLEANUP:-1}"
BACKUP_DIR="${BACKUP_DIR:-/opt/app/backups}"
DEPLOY_USER="${DEPLOY_USER:-deploy}"
# image = pull das imagens do GHCR (default, rápido); build = compila no host.
DEPLOY_MODE="${DEPLOY_MODE:-image}"
SIGAV_IMAGE_PREFIX="${SIGAV_IMAGE_PREFIX:-ghcr.io/defesatecnologia-lang/sigav}"
# Tag das imagens: preenchida abaixo com o SHA do commit alvo (imutável).
SIGAV_IMAGE_TAG="${SIGAV_IMAGE_TAG:-}"
# Serviços de aplicação publicados como imagem (o caddy continua build local).
APP_SERVICES=(backend frontend)

cd "${APP_DIR}"

read -r -a compose_files <<< "${COMPOSE_FILES}"
compose() {
  docker compose "${compose_files[@]/#/-f}" "$@"
}

if [ ! -d .git ]; then
  echo "[deploy] ERROR: ${APP_DIR} não é um repo git" >&2
  exit 1
fi

log() { printf '[deploy] %s\n' "$*"; }

# --- 1. Atualizar refs (necessário para resolver o default origin/main) ------
if ! git fetch --prune origin 2>&1 | tail -n2; then
  if [ "${TARGET_REF}" = "origin/main" ]; then
    log "ERROR: git fetch falhou — não é possível resolver origin/main" >&2
    exit 1
  fi
  log "AVISO: git fetch falhou — usando ref local ${TARGET_REF}"
fi

PREV_REF="$(git rev-parse --short HEAD)"
# SHA completo anterior: necessário para o rollback por imagem (a tag é o SHA).
PREV_COMMIT="$(git rev-parse HEAD)"
log "iniciando deploy de ${TARGET_REF} (atual: ${PREV_REF}) em ${APP_DIR}"

# --- Login opcional no GHCR (repo público: pull funciona sem credencial) -----
GHCR_LOGGED_IN=0
ghcr_login() {
  if [ -n "${GHCR_USER:-}" ] && [ -n "${GHCR_TOKEN:-}" ]; then
    log "autenticando no ghcr.io como ${GHCR_USER}"
    # --password-stdin: a credencial não aparece na lista de processos.
    if printf '%s' "${GHCR_TOKEN}" | docker login ghcr.io -u "${GHCR_USER}" --password-stdin >/dev/null 2>&1; then
      GHCR_LOGGED_IN=1
      log "login no ghcr.io concluído"
    else
      log "AVISO: login no ghcr.io falhou — seguindo sem credencial (pacotes públicos?)"
    fi
  else
    log "sem GHCR_USER/GHCR_TOKEN: pull anônimo (ok para repositório público)"
  fi
}

ghcr_logout() {
  if [ "${GHCR_LOGGED_IN}" = "1" ]; then
    # Não deixa o token do registry persistido em ~/.docker/config.json.
    docker logout ghcr.io >/dev/null 2>&1 || true
    GHCR_LOGGED_IN=0
  fi
}

# --- Imagens: pull (modo image) com fallback para build local ----------------
deploy_images() {
  local tag="$1"
  export SIGAV_IMAGE_TAG="${tag}"
  export APP_VERSION="$(git describe --tags --always --dirty 2>/dev/null || git rev-parse --short HEAD)"
  log "baixando imagens publicadas (${SIGAV_IMAGE_PREFIX}-{backend,frontend}:${tag})..."
  if compose pull "${APP_SERVICES[@]}"; then
    log "pull concluído: imagens ${tag} prontas no host"
    DEPLOY_PULLED_IMAGE=1
    return 0
  fi
  log "AVISO: pull falhou — fallback para build local (lento)"
  compose build
}

wait_for_health() {
  # Tempo MÁXIMO total de espera pelo container saudável, em segundos.
  # HEALTH_RETRIES (número de tentativas) segue aceito para compatibilidade;
  # sem ele, o total vem de HEALTH_TIMEOUT / HEALTH_INTERVAL.
  # Intervalo e timeout precisam ser inteiros (bash faz aritmética inteira) —
  # valor inválido cai no default em vez de quebrar o cálculo.
  local interval="${HEALTH_INTERVAL:-5}"
  local timeout="${HEALTH_TIMEOUT:-600}"
  case "${interval}" in ''|*[!0-9]*) interval=5 ;; esac
  case "${timeout}" in ''|*[!0-9]*) timeout=600 ;; esac
  local retries
  if [ -n "${HEALTH_RETRIES:-}" ]; then
    retries="${HEALTH_RETRIES}"
  else
    retries=$(( timeout / interval ))
  fi
  local i
  # Aviso ao operador (e ao log do job de deploy): a subida não é imediata —
  # `up -d` cria o container, mas o app leva tempo (migrate + seeds) até o
  # healthcheck virar "healthy".
  # O valor de HEALTH_TIMEOUT tem de casar com o `start_period` do backend em
  # docker-compose.prod.yml: se o Docker marcar o container "unhealthy" antes
  # do fim da espera (start_period + retries x interval), este loop nunca vê
  # "healthy" e o deploy faz rollback mesmo com o app subindo.
  printf '==> Aguardando container healthy (máx. %ss)\n' "$(( retries * interval ))"
  for i in $(seq 1 "${retries}"); do
    local backend_status
    backend_status="$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}no-healthcheck{{end}}' \
      "$(compose ps -q backend 2>/dev/null | head -n1)" 2>/dev/null || echo "unknown")"
    if [ "${backend_status}" = "healthy" ]; then
      log "backend saudável (tentativa ${i})"
      return 0
    fi
    sleep "${interval}"
  done
  log "ERROR: backend não ficou saudável após $(( retries * interval ))s (${retries} tentativas)" >&2
  return 1
}

# --- Limpeza de imagens antigas ---------------------------------------------
# Cada deploy baixa as imagens com a tag do SHA (imutável, para o rollback),
# mas o Docker não apaga a imagem da tag anterior — sem isto o host acumula um
# par de imagens por deploy. Mantém a atual e a anterior, remove as demais tags
# de sigav-{backend,frontend} e as imagens dangling de um build de fallback /
# rebuild do caddy. Nada de `prune -a`: apagaria imagens de outras stacks.
cleanup_old_images() {
  if [ "${IMAGE_CLEANUP}" != "1" ]; then
    return 0
  fi
  log "limpeza: removendo imagens antigas (mantém atual + anterior p/ rollback)..."
  local svc repo tag keep_id ref img_id kid keep
  local -a keep_ids=()
  for svc in "${APP_SERVICES[@]}"; do
    repo="${SIGAV_IMAGE_PREFIX}-${svc}"
    keep_ids=()
    for tag in "${SIGAV_IMAGE_TAG}" "${TARGET_COMMIT:-}" "${PREV_COMMIT:-}"; do
      if [ -z "${tag}" ]; then
        continue
      fi
      keep_id="$(docker images --filter=reference="${repo}:${tag}" --format '{{.ID}}' 2>/dev/null | head -n1 || true)"
      if [ -n "${keep_id}" ]; then
        keep_ids+=("${keep_id}")
      fi
    done
    docker images "${repo}" --format '{{.Repository}}:{{.Tag}} {{.ID}}' 2>/dev/null | while read -r ref img_id; do
      if [ "${ref}" = "<none>:<none>" ]; then
        continue
      fi
      keep=0
      for kid in "${keep_ids[@]+"${keep_ids[@]}"}"; do
        if [ "${kid}" = "${img_id}" ]; then
          keep=1
        fi
      done
      if [ "${keep}" = "1" ]; then
        continue
      fi
      log "imagem antiga removida: ${ref}"
      docker rmi "${ref}" >/dev/null 2>&1 || true
    done
  done
  docker image prune -f >/dev/null 2>&1 || log "AVISO: docker image prune falhou (sem impacto no deploy)"
}

rollback() {
  log "ROLLBACK: voltando para ${PREV_REF}"
  git checkout --detach "${PREV_COMMIT}" 2>/dev/null || git checkout --detach "origin/main"
  export APP_VERSION="$(git describe --tags --always --dirty 2>/dev/null || git rev-parse --short HEAD)"
  if [ "${DEPLOY_MODE}" = "image" ]; then
    # Se o deploy atual usou imagens publicadas, o rollback também volta por
    # imagem (SHA anterior). Se a imagem antiga não existir no GHCR
    # (ex.: deploy feito pelo fluxo antigo, só build local), o pull falha e o
    # fallback recompila no host.
    if [ "${DEPLOY_PULLED_IMAGE:-0}" = "1" ]; then
      deploy_images "${PREV_COMMIT}" || true
    else
      compose build || true
    fi
  else
    compose build || true
  fi
  compose up -d --remove-orphans || true
  wait_for_health || log "AVISO: healthcheck falhou após rollback — intervenção manual necessária"
  ghcr_logout
  log "ROLLBACK concluído em ${PREV_REF}"
}

# --- 2. Backup pré-deploy (fail-closed quando GPG requerido) ----------------
if [ "${RUN_BACKUP}" = "1" ] && [ -f scripts/backup.sh ]; then
  log "executando backup pré-deploy (RUN_BACKUP=1)"
  if ! BACKUP_DIR="${BACKUP_DIR}" bash scripts/backup.sh; then
    log "ERROR: backup pré-deploy falhou — abortando deploy (não deploya sem backup)" >&2
    exit 1
  fi
fi

# --- 3. Resolver ref alvo ----------------------------------------------------
if git rev-parse --verify "${TARGET_REF}^{commit}" >/dev/null 2>&1; then
  TARGET_COMMIT="$(git rev-parse "${TARGET_REF}^{commit}")"
elif git rev-parse --verify "origin/${TARGET_REF}^{commit}" >/dev/null 2>&1; then
  TARGET_COMMIT="$(git rev-parse "origin/${TARGET_REF}^{commit}")"
else
  log "ERROR: ref ${TARGET_REF} não encontrado (local ou origin)" >&2
  exit 1
fi
log "ref resolvido: ${TARGET_COMMIT}"

# --- 4. Checkout do ref alvo (detached — deploy imutável) --------------------
git checkout --detach "${TARGET_COMMIT}"
TARGET_SHORT="$(git rev-parse --short HEAD)"
# Tag imutável das imagens GHCR deste deploy (SHA completo). Com SIGAV_IMAGE_TAG
# já definido no ambiente (manual), o valor é respeitado.
SIGAV_IMAGE_TAG="${SIGAV_IMAGE_TAG:-${TARGET_COMMIT}}"
log "checkout concluído: ${TARGET_SHORT} (imagem: ...${SIGAV_IMAGE_TAG: -12})"

# --- 5. Imagens: pull (modo image) ou build (modo build) ---------------------
if [ "${DEPLOY_MODE}" = "image" ]; then
  ghcr_login
  if ! deploy_images "${SIGAV_IMAGE_TAG}"; then
    log "ERROR: pull e build falharam" >&2
    rollback
    exit 2
  fi
else
  log "modo build: compilando imagens no host (${COMPOSE_FILES})..."
  export APP_VERSION="$(git describe --tags --always --dirty 2>/dev/null || git rev-parse --short HEAD)"
  if ! compose build; then
    log "ERROR: build falhou" >&2
    rollback
    exit 2
  fi
fi

log "subindo serviços (${COMPOSE_FILES})..."
if ! compose up -d --remove-orphans; then
  log "ERROR: up falhou" >&2
  rollback
  exit 2
fi

# --- 6. Healthcheck ----------------------------------------------------------
if ! wait_for_health; then
  log "ERROR: healthcheck falhou — executando rollback" >&2
  rollback
  exit 2
fi

# --- 7. Saneamento pós-deploy (sem forçar migração manual) -------------------
log "verificando migrações pendentes (deploy automático no entrypoint)..."
if compose ps --format '{{.Service}}\t{{.Status}}' | grep -q "Restarting"; then
  log "AVISO: há serviço em estado Restarting — verificar docker compose -f ${COMPOSE_FILES} ps"
fi

cleanup_old_images

log "deploy concluído com sucesso: ${TARGET_SHORT} (anterior: ${PREV_REF})"
ghcr_logout
exit 0
