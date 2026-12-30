# DEPLOY — SIGAV

> Guia de implantação em produção. Coberto por `docs/auditoria/AUDIT_REPORT.md` (nota 7.5/10).
> Versão do documento: 1.0 · Atualizado em 2026-08-12

---

## 1. Pré-requisitos

> **Deploy para a empresa:** antes de implantar a partir de um repositório de
> organização corporativa, siga `docs/operacional/FORK-EMPRESA.md` (fork do
> repositório, habilitação de Actions/secrets e repontuação das URLs).
>
> **Deploy automático via GitHub Actions:** passo a passo em
> `docs/operacional/ATIVAR-DEPLOY-GITHUB.md`.

| Item | Obrigatório | Observação |
|---|---|---|
| Debian 13 "trixie" (64-bit) | ✅ | Host suportado; provisionamento em `docs/operacional/HOST-PROVISIONING-ONPREMISE.md` (Ubuntu 22.04/24.04 LTS também funciona) |
| Docker Engine ≥ 24 | ✅ | `docker --version` |
| Docker Compose v2 | ✅ | `docker compose version` |
| Portas 80 e 443 livres no host | ✅ | Caddy escuta ambas |
| Domínio apontando (DNS A/AAAA) para o host | ✅ | Necessário para TLS Let's Encrypt |
| E-mail válido para Let's Encrypt | ✅ | `ACME_EMAIL` |
| `openssl` (gerar segredos) | ✅ | Gera `JWT_SECRET` e `ADMIN_PASSWORD` |
| 2 GB RAM, 2 vCPU, 20 GB disco | Mínimo | Produção pequena; ver §8 sobre escala |

Verifique o ambiente:

```bash
docker --version && docker compose version
ss -ltnp 'sport = :80 or sport = :443'   # deve virar vazio
```

> **Não há** requisito de Node.js, npm, Prisma ou SQLite CLI no host — tudo
> roda dentro dos containers. Instalar essas ferramentas no host é opcional,
> apenas para desenvolvimento.

### 1.1 Fluxo de mudança (padrão do repositório)

1. Fazer o commit na branch **`fix/dev-development`** (nunca direto no `main`).
2. Aguardar o CI e o Security Gate **verdes** nessa branch.
3. Abrir PR de `fix/dev-development` → **`main`** e mergear após revisão.
4. No servidor: `git fetch origin && git pull --ff-only origin main`, subir a
   stack e validar `/api/health`.

> O servidor consome `main`. Commits diretos no `main` pulam o CI e o PR —
> evite. Exceções devem ser registradas e, de preferência, seguidas de PR
> retrospectivo.

---

## 2. Variantes de deploy

| Arquivo | Quando usar | Secrets | Dados persistentes |
|---|---|---|---|
| `docker-compose.yml` | Produção padrão (TLS Let's Encrypt) | variáveis de ambiente (`.env`) | volumes nomeados |
| `docker-compose.prod.yml` | Produção com secrets em arquivo (`docker compose up`, não-Swarm) | arquivos `0600` em `scripts/secrets` (`*_FILE`) | bind mounts em `/mnt/sstv-sigav` (RAID6 externo) |
| `docker-compose.local.yml` | Teste local (HTTP, sem TLS) | `.env.local` | volume nomeado (backend-data) |
| `docker-compose.preprod.yml` | Ensaio pré-produção no servidor final (sobe sobre o `prod`, TLS interno por IP) | Docker secrets (ensaio) | bind mounts em `/mnt/sstv-sigav` |

> **Imagens prontas do GHCR:** o `docker-compose.prod.yml` (e o overlay
> `docker-compose.lan-prod.yml`) referenciam as imagens publicadas pelo CI
> (`ghcr.io/defesatecnologia-lang/sigav-backend:<sha>` e `-frontend:<sha>`) em
> vez de compilar no host. Ver §5.3.
| `docker-compose.monitoring.yml` | Stack de observabilidade (prometheus, grafana, loki, promtail) | — | — |

> Detalhes de cada variante em `README.md` → "Docker Compose (variantes)".
>
> **Antes do go-live:** roteiro de ensaio no servidor final em
> `docs/operacional/ENSAIO-PRE-PRODUCAO.md`.

### 2.1 Selecionar o Caddyfile (`CADDYFILE`)

O serviço `caddy` do compose monta o arquivo `Caddyfile.${CADDYFILE:-prod}`
em `/etc/caddy/Caddyfile`. Assim, sem editar o compose, você escolhe o modo:

| `CADDYFILE` | Arquivo | Uso | Porta |
|---|---|---|---|
| `prod` (default) | `Caddyfile.prod` | TLS Let's Encrypt (domínio No-IP ou próprio) | 80/443 |
| `ip` | `Caddyfile.ip` | Acesso por IP — HTTP (`:80`) ou `tls internal` (`:443`) | 80/443 |
| `local` | `Caddyfile.local` | Homologação/LAN sem TLS | 3000 |
| `lan-prod` (overlay) | `Caddyfile.lan-prod` | Produção em LAN sem domínio, TLS autoassinado (via `docker-compose.lan-prod.yml`) | 5000 |

Exemplos:

```bash
# Produção com domínio (default; ou exporte CADDYFILE=prod)
docker compose up -d --build

# Acesso por IP (HTTP, sem certificado)
CADDYFILE=ip docker compose up -d --build

# Homologação local
CADDYFILE=local docker compose up -d --build
```

> No modo `ip` e `local` os secrets/variáveis `DOMAIN`/`ACME_EMAIL` não são
> usados pelo Caddyfile — podem ficar vazios (apenas avisos no boot).

> **Redes Docker:** backend e frontend ficam apenas em `backend-net`
> (`internal: true`). O Caddy também participa de `prod-ingress`, uma bridge
> não interna necessária para o Docker publicar as portas 80/443 (e 5000 no
> overlay LAN). Não conecte backend/frontend à rede de ingresso.

---

## 3. Variáveis de ambiente

### 3.1 Obrigatórias (produção — `docker-compose.yml`)

| Variável | Descrição | Como gerar |
|---|---|---|
| `DOMAIN` | Domínio público (ex: `controle.prefeitura.gov.br`) | DNS |
| `ACME_EMAIL` | E-mail do responsável para Let's Encrypt | — |
| `ADMIN_EMAIL` | Login do admin bootstrap (ex: `admin@empresa.local`) | — |
| `ADMIN_PASSWORD` | Senha inicial do admin (será forçada a trocar no 1º login) | `openssl rand -base64 32` |
| `JWT_SECRET` | Segredo de assinatura JWT compartilhado com o frontend (middleware) | `openssl rand -base64 32` |

> ⚠️ **Atenção ao `JWT_SECRET`**: se for alterado após o sistema em produção,
> **todas as sessões ativas serão invalidadas** (esperado após rotação de
> segredo). Programe a rotação em janela de manutenção.

### 3.2 Opcionais (com defaults)

| Variável | Default | Descrição |
|---|---|---|
| `ADMIN_USERNAME` | `admin` | Username do admin bootstrap |
| `BACKEND_PORT` | `8080` | Porta interna do backend |
| `PORT` | `3333` | Porta interna do frontend (Next.js) |
| `CORS_ORIGIN` | `https://${DOMAIN}` | Origem permitida (modo produção) |
| `TRUST_PROXY` | `true` (compose) | Confiar em `X-Forwarded-*` do Caddy |
| `NODE_ENV` | `production` | Ambiente |
| `SWAGGER_ENABLED` | `true` (dev) | Swagger em `/api/swagger` (ver §7) |

### 3.3 Modo de passar variáveis

- **Com `.env`** (recomendado para `docker-compose.yml`):

  ```bash
  cat > .env <<'EOF'
  DOMAIN=controle.example.gov.br
  ACME_EMAIL=sre@example.gov.br
  ADMIN_EMAIL=admin@empresa.local
  ADMIN_PASSWORD=<cole a saída de: openssl rand -base64 32>
  JWT_SECRET=<cole a saída de: openssl rand -base64 32>
  EOF
  chmod 600 .env
  ```

  Em seguida `docker compose up -d --build` (o compose lê `.env` automaticamente).

- **Na linha de comando** (uma única vez):

  ```bash
  DOMAIN=controle.example.gov.br ACME_EMAIL=sre@example.gov.br \
  ADMIN_EMAIL=admin@empresa.local ADMIN_PASSWORD=$(openssl rand -base64 32) \
  JWT_SECRET=$(openssl rand -base64 32) \
  docker compose up -d --build
  ```

---

## 4. Docker Secrets (produção com `docker-compose.prod.yml`)

O `docker-compose.prod.yml` usa **secrets file-based**, compatíveis com
`docker compose up` (não-Swarm). Crie os arquivos antes do `up`, com `0644`,
em `./scripts/secrets` (diretório `0700`, gitignored e fora do build context):

```bash
cd /opt/sistemas/sigav
mkdir -p scripts/secrets && chmod 700 scripts/secrets
printf '%s' 'controle.example.gov.br' > scripts/secrets/domain
printf '%s' 'sre@example.gov.br'      > scripts/secrets/acme_email
printf '%s' 'admin@empresa.local'     > scripts/secrets/admin_email
printf '%s' 'admin'                   > scripts/secrets/admin_username
openssl rand -base64 48              > scripts/secrets/admin_password
openssl rand -base64 48              > scripts/secrets/jwt_secret
# SMTP opcional:
printf '%s' 'smtp-password'           > scripts/secrets/smtp_password
chmod 644 scripts/secrets/*
```

> Use `0644` nos arquivos (o Docker preserva o mode no mount e os containers
> rodam como UID `1002` / usuário `caddy`) e `0700` no diretório. `0600` dentro
> do host provoca `Permission denied` ao ler `/run/secrets/*` no container.

> `external: true` (Swarm/`docker stack deploy`) **não** funciona com
> `docker compose up`: o Compose falha com `unsupported external secret`.
> Se precisar de Swarm, troque `file:` por `external: true` e use
> `docker secret create` / `docker stack deploy`.

Os containers leem:

- `ADMIN_EMAIL_FILE=/run/secrets/admin_email`
- `ADMIN_USERNAME_FILE=/run/secrets/admin_username`
- `ADMIN_PASSWORD_FILE=/run/secrets/admin_password`
- `JWT_SECRET_FILE=/run/secrets/jwt_secret` (frontend)
- `ACME_EMAIL_FILE=/run/secrets/acme_email` (caddy)
- `DOMAIN_FILE=/run/secrets/domain` (caddy)

> O segredo JWT **também** fica persistido no banco SQLite pela `config.seed.ts`
> (entrada `internal.jwtSecret`, `locked=true`). A secret Docker é a fonte
> autoritativa para o frontend; a do banco é usada pelo backend para assinar.

### Chave HMAC dos certificados (variável de ambiente)

Diferente dos secrets acima, a chave HMAC dos certificados de
autenticidade é lida do **ambiente** do backend
(`CERTIFICATE_HMAC_SECRET` — sem variante `*_FILE` e sem chave padrão),
repassada pelo `docker-compose.prod.yml` a partir do `.env` do host.
Gere uma única vez no servidor:

```bash
openssl rand -base64 32   # copie a saída
printf '%s\n' 'CERTIFICATE_HMAC_SECRET=<cole a saída>' >> .env
chmod 600 .env
# recrie o backend com os mesmos arquivos do deploy, ex.:
docker compose -f docker-compose.prod.yml -f docker-compose.lan-prod.yml up -d backend
```

- `CERTIFICATE_HMAC_KEY_VERSION` (padrão `1`) é a versão da chave gravada
  em cada certificado emitido.
- Sem `CERTIFICATE_HMAC_SECRET`, a emissão falha e o share conclui **sem
  certificado** (com log/auditoria) — jamais é usada chave padrão.
- Rotação: mova a chave atual para `CERTIFICATE_HMAC_SECRET_V1`, gere a
  nova em `CERTIFICATE_HMAC_SECRET_V2` e defina
  `CERTIFICATE_HMAC_KEY_VERSION=2` no `.env` do host; mantenha a V1
  enquanto houver certificados v1 (versão sem chave retorna erro de
  validação, nunca "válido") e recrie o backend.
- Nunca versione o valor — só o nome da variável (o `.env` do host é
  gitignored).

---

## 5. Passo a passo — Produção padrão (`docker-compose.yml`)

```bash
# 1. Clonar o repositório no host
git clone https://github.com/elciomsantos/controle-share-videos-v1.0.git
cd controle-share-videos-v1.0

# 2. Criar o .env (ver §3.3) e proteger as permissões
chmod 600 .env

# 3. Subir a stack (build das images na primeira vez; ~3-5 min)
docker compose up -d --build

# 4. Acompanhar a subida
docker compose logs -f backend frontend caddy
# Saia com Ctrl+C (apenas acompanha; containers continuam rodando)
```

### 5.1 Verificar saúde

```bash
# Backend (porta 8080 interna → via Caddy faça https://<DOMAIN>/api/health)
docker exec controle-share-videos-backend curl -fs http://127.0.0.1:8080/api/health
# Esperado: OK

# Frontend (porta 3333 interna)
docker exec controle-share-videos-frontend curl -fs http://127.0.0.1:3333
# Esperado: HTML 200

# Caddy (validar config)
docker exec controle-share-videos-caddy caddy validate --config /etc/caddy/Caddyfile
```

Se todos os três responderem, acesse `https://<DOMAIN>` e faça login com
`ADMIN_EMAIL` / `ADMIN_PASSWORD`. No **primeiro login** será pedida a troca
de senha (regra `passwordMustChange`).

### 5.2 Primeiros passos pós-deploy

1. **Trocar a senha do admin** (obrigatório no primeiro login).
2. Revisar `Administração → Configurações` e ajustar: `general.appName`,
   `general.appUrl`, `share.maxExpiration`, `share.defaultExpiration`.
3. Criar usuários dos papéis `operador` / `auditor` conforme a equipe.
4. (Opcional) Configurar SMTP em `Administração → Configurações → smtp`.

### 5.3 Imagens do GHCR — deploy sem compilar no host

Nos compostes de produção (`docker-compose.prod.yml` +
`docker-compose.lan-prod.yml`), `backend` e `frontend` usam **imagens
publicadas pelo CI** no GitHub Container Registry, tagueadas com o SHA do
commit:

```bash
# deploy automático (workflow): DEPLOY_MODE=image → apenas baixa as camadas
docker compose -f docker-compose.prod.yml pull backend frontend
docker compose -f docker-compose.prod.yml up -d
```

Prefixos e tag são configuráveis (defaults já apontam para este repositório):

| Variável | Default | Uso |
|---|---|---|
| `SIGAV_IMAGE_PREFIX` | `ghcr.io/defesatecnologia-lang/sigav` | origem das imagens (forks sobrescrevem) |
| `SIGAV_IMAGE_TAG` | `latest` (manual) | o script de deploy exporta o **SHA completo** do commit |

Pontos de atenção:

- **Sem credencial:** o repositório é público, então `docker compose pull`
  funciona anonimamente. Se os pacotes ficarem privados, defina `GHCR_USER` /
  `GHCR_TOKEN` em `/etc/default/sigav-deploy`.
- **Fallback de build:** o `build:` segue no compose. Para compilar no host
  (GHCR indisponível, teste de alteração local), use
  `DEPLOY_MODE=build ./scripts/deploy/deploy_sigav.sh` ou
  `docker compose build` — o deploy fica lento como antes.
- **Arquitetura:** as imagens são publicadas em `linux/amd64`. Em host ARM64,
  habilite multi-arch no job `publish-images` do CI.
- **`caddy`** continua com build local no compose (imagem pequena e raramente
  muda); `docker compose up -d` a reutiliza sem reconstruir quando nada muda.

---

## 6. Caddyfile de produção

O `reverse-proxy/Caddyfile.prod` já vem com:

- **TLS** automático via Let's Encrypt (`tls {$ACME_EMAIL}`), TLS 1.2/1.3,
  cifras fortes (AES-256-GCM / ChaCha20-Poly1305).
- **HSTS** com preload (2 anos), `X-Frame-Options: DENY`, `X-Content-Type-Options:
  nosniff`, `Referrer-Policy`, cross-origin isolation, `Permissions-Policy`.
- **CSP** estrita (H-01 / S-05): `default-src 'self'; script-src 'self'
  'sha256-u7Co9mML413Iqc/uZHb6yQFWo87/jCX80+mFesBl7nE='; style-src 'self'
  'unsafe-inline' ...` — o hash autoriza apenas o `ColorSchemeScript` do Mantine
  (sem `unsafe-inline`); recalcular após atualizar o Mantine.
- **Rate limit** no edge: `100 req / 10s` por IP (zona `dynamic`) e
  `10 req / 60s` para endpoints de auth (zona `auth`).
- **Health check** interno `/api/health` restrito a redes internas
  (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `127.0.0.0/8`).
- **Métricas** `/api/metrics` restrito às mesmas redes internas (SEC-NEW-2):
  o Prometheus coleta via rede Docker (`backend:8080`), nunca pela internet.
- **Logs** JSON com filtro `replace pwd REDACTED` (SEC-05: mascara senha
  em query string quando `share.includePasswordInShareLink=true`).
- **Tokens de reset/verify fora do path** (SEC-NEW-1): links dos e-mails usam
  fragment `#token=...` e o pedido de reset trafega em `POST /api/auth/resetPassword/request`
  (body `{email}`) — nada de token/e-mail nos access logs do Caddy.

### 6.1 Como adaptar o domínio

O domínio entra pela variável `DOMAIN` (lida via `{$DOMAIN}` no Caddyfile).
Não edite o Caddyfile — apenas ajuste `.env`:

```bash
# .env
DOMAIN=novo.dominio.gov.br
ACME_EMAIL=novo@email.gov.br
```

```bash
docker compose up -d   # Caddy re-emitirá certificado para o novo domínio
```

> Em homologação sem TLS, use `reverse-proxy/Caddyfile.local` (porta 3000,
> sem HTTPS, sem rate limit) — basta `CADDYFILE=local`. Em proxy reverso atrás
> de outro TLS terminator (ex: Cloudflare, nginx externo), use
> `reverse-proxy/Caddyfile.trust-proxy`.

### 6.2 Acesso por IP (sem domínio)

> ⚠️ **Let's Encrypt não emite certificado para IP nu** — o `Caddyfile.prod`
> (`https://{$DOMAIN}` + `tls {$ACME_EMAIL}`) falha se `DOMAIN` for um IP.
> Use `CADDYFILE=ip` (arquivo `reverse-proxy/Caddyfile.ip`), que traz duas
> variantes:

- **C1 — HTTP puro (`:80`)** — padrão do arquivo. Para uso externo/LAN sem
  certificado. `general.appUrl = http://<ip-publico>`.
- **C2 — TLS autoassinado (`:443`, `tls internal`)** — bloco comentado no
  arquivo; descomente para HTTPS por IP (navegador exibirá aviso de
  certificado não confiável).

**Configuração para o modo IP (`docker-compose.yml`):**

```bash
cat > .env <<'EOF'
CADDYFILE=ip
ADMIN_EMAIL=admin@empresa.local
ADMIN_PASSWORD=<openssl rand -base64 32>
JWT_SECRET=<openssl rand -base64 32>
# Substitua pelo IP público fixo (ou IP da LAN, se for uso interno):
CORS_ORIGIN=http://192.168.1.50
API_URL=http://192.168.1.50/api
EOF
docker compose up -d --build
```

Depois defina `general.appUrl = http://192.168.1.50` (Administração →
Configurações → Geral), para links de share/email usarem a URL correta.

> Sem criptografia em trânsito (C1) — **não usar em produção com dados
> sensíveis**. Para exposição pública real, prefira um domínio (modos 6.1
> No-IP ou domínio próprio).

### 6.3 Acesso por IP via WSL2 (Windows + Docker no WSL2)

Ambiente de **teste/desenvolvimento** em que o Docker roda nativo dentro do
WSL2 (modo NAT) e o Windows expõe as portas na LAN via `netsh portproxy`.

**Topologia:** `Windows IP da LAN (ex: 192.168.0.200)` → portproxy →
`IP do WSL2 (172.30.x.y, muda a cada boot)` → `container Caddy :3000`.

> O IP do WSL2 **muda a cada reinício** do WSL — por isso os scripts usam
> `wsl.exe hostname -I` para descobrir o IP atual dinamicamente (não
> hardcodam o IP).

**Scripts utilitários (`scripts/wsl2/`):**

| Script | Função |
|---|---|
| `apply-portproxy.ps1` | Descobre o IP do WSL2, cria portproxy `0.0.0.0:3000/3333/8090 → <IP-WSL2>`, garante regras de firewall inbound e testa. **Rode como Administrador.** |
| `clear-portproxy.ps1` | Remove as regras portproxy (limpeza). |
| `fix-wsl-restart.ps1` | One-shot pós-reboot: `wsl --shutdown` → boot da distro → inicia Docker → `compose up -d` → chama `apply-portproxy.ps1` → garante o override de `Hostname` no `hosts` do Windows. **Rode como Administrador.** |

#### Domínio NO-IP + NAT loopback

Para expor pelo domínio dinâmico (ex.: NO-IP), o roteador precisa **encaminhar a porta 3000**
para o IP LAN do Windows (`192.168.0.200`) e, para acesso **de dentro da própria LAN**, é
necessário **NAT loopback/hairpin** no roteador. Sem ele, `http://<dominio>:3000` trava quando
acessado de dentro da mesma rede (o roteador não redireciona o próprio IP público de volta).

Se o roteador não suporta NAT loopback, o `fix-wsl-restart.ps1` adiciona automaticamente o
override no arquivo `hosts` do Windows (`<IP-LAN>  <dominio>`), fazendo o domínio resolver
para o IP local. Isso só vale **dentro da LAN**; fora dela o domínio aponta direto para o IP
público. Parâmetros do script: `-Hostname` (default `gmlondrina-share.ddns.net`) e `-LanIP`
(default `192.168.0.200`); use `-SkipHostsOverride` para desativar.

**Como usar (PowerShell como Administrador):**

```powershell
powershell -ExecutionPolicy Bypass -File scripts\wsl2\apply-portproxy.ps1
# ou, para reinício completo (computador reiniciou / IP do WSL2 mudou):
powershell -ExecutionPolicy Bypass -File scripts\wsl2\fix-wsl-restart.ps1
```

Se a máquina não usa os defaults (distro Debian, usuário `urubu`, caminho
`/home/urubu/projects/controle-share-videos-v1.0`), passe os parâmetros:

```powershell
.\scripts\wsl2\fix-wsl-restart.ps1 -Distro Ubuntu -User nome \
  -ProjectPath /home/nome/projects/controle-share-videos-v1.0
```

**Passo a passo (primeira vez):**

1. Suba a stack no WSL2: `docker compose -f docker-compose.local.yml --env-file .env.local up -d --build`
2. No Windows, rode `apply-portproxy.ps1` como Administrador.
3. Teste pelo Windows: `http://localhost:3000` e por outro PC da LAN: `http://<IP-da-LAN-do-Windows>:3000`.
4. Defina `general.appUrl` para a URL usada nos links de share/email: `http://<IP-da-LAN-do-Windows>:3000` localmente, ou `http://<dominio-noip>:3000` se usar domínio NO-IP (Administração → Configurações → Geral; no banco, tabela `Config`, `UPDATE "Config" SET value='http://...' WHERE name='appUrl';` + **reinicie o backend** — o config é carregado em memória no boot).
5. **`general.secureCookies` deve ser `false` em acesso HTTP por IP.** O default é `true`, e o navegador **não envia cookies `Secure`** em origem HTTP não confiável (IP ≠ `localhost`/HTTPS) — isso quebra CSRF e sessão: `signIn` → `403 csrf_invalid`, `/api/auth/token` → `403`, `/api/users/me` → `401`. No banco (tabela `Config`), `UPDATE "Config" SET value='false' WHERE name='secureCookies';` e **reinicie o backend** (o config é carregado em memória no boot). Após isso, `Set-Cookie` sai sem `Secure` e o login funciona.

> O aviso `Cross-Origin-Opener-Policy header has been ignored` no console é
> **benigno** — COOP/COEP só se aplicam a origens confiáveis (HTTPS ou
> `localhost`); em HTTP por IP o navegador ignora esses headers.
>
> **Portas mapeadas:** 3000 (Caddy → app), 3333 (frontend interno),
> 8090 (backend interno) — as duas últimas são utilitárias (debug).
>
> **Troubleshooting:** se `localhost:3000` responde mas `http://<IP-LAN>:3000`
> dá timeout e os containers estão `healthy`, verifique o **iptables do Docker
> no WSL2**: a rede bridge pode ter perdido as regras `FORWARD ACCEPT` (política
> `DROP`). Recrie a rede: `docker compose -f docker-compose.local.yml down && up -d`
> (volumes nomeados preservam os dados). Sintoma: containers saudáveis entre si
> não se comunicam, mas host→container funciona.

### 6.4 Implantação em LAN sem domínio — HTTPS autoassinado em `10.10.10.153:5000`

Quando ainda não há domínio, use o overlay `docker-compose.lan-prod.yml` sobre o
compose de produção. Ele **preserva RAID6, secrets, hardening e healthchecks** e
só troca o ingresso do Caddy:

- `https://10.10.10.153:5000` — acesso principal (certificado local `tls internal`);
- `http://10.10.10.153/` (porta 80) — redireciona para o HTTPS na porta 5000;
- `general.appUrl = https://10.10.10.153:5000` — aplicado ao banco no boot via
  `APP_URL`, inclusive em bancos já existentes em `/mnt/sstv-sigav`;
- `general.secureCookies` permanece `true` (há TLS real; cookies `__Host-`
  continuam funcionando).

> ⚠️ A porta 5000 é **HTTPS**. Abrir `http://10.10.10.153:5000` não funciona —
> use `https://` explicitamente ou entre pela porta 80 e seja redirecionado.

**No host de produção (`/opt/controle-share-videos-v1.0`):**

```bash
# .env (gitignored) — defaults do overlay já são 10.10.10.153:5000
cat > .env <<'EOF'
DATA_ROOT=/mnt/sstv-sigav
LAN_HOST=10.10.10.153
LAN_PORT=5000
COMPOSE_FILES="docker-compose.prod.yml docker-compose.lan-prod.yml"
EOF

# RAID6 precisa estar montado antes (docs/operacional/STORAGE-EXTERNO-RAID6.md)
sudo mkdir -p /mnt/sstv-sigav/{uploads,audit-worm,images}
sudo chown -R 1002:1002 /mnt/sstv-sigav

docker compose -f docker-compose.prod.yml \
               -f docker-compose.lan-prod.yml up -d --build

# Verificação
curl -kfsS https://10.10.10.153:5000/api/health
```

O deploy automático também aceita o overlay: defina `COMPOSE_FILES` no ambiente
do `scripts/deploy/deploy_sigav.sh` (ou no job de deploy do GitHub Actions). Para
executar só o script no host, coloque as mesmas variáveis em
`/etc/default/sigav-deploy`, que é carregado automaticamente; o script continua
aceitando `COMPOSE_FILE` para um único arquivo.

**Certificado autoassinado:** o navegador avisará na primeira visita. Para
eliminar o aviso nas máquinas da LAN, exporte a CA do Caddy e instale-a como
autoridade de confiança:

```bash
docker compose -f docker-compose.prod.yml \
               -f docker-compose.lan-prod.yml exec -T caddy \
  cat /data/caddy/pki/authorities/local/root.crt > /tmp/sigav-lan-ca.crt
# Distribuir /tmp/sigav-lan-ca.crt (Windows: Trusted Root Certification
# Authorities; Linux: /usr/local/share/ca-certificates + update-ca-certificates)
```

> Enquanto a CA não for instalada, o navegador também bloqueia o registro do
> Service Worker (`An SSL certificate error occurred when fetching the script`
> em `/sw.js`). Isso é esperado: a aplicação funciona normalmente, sem o PWA
> offline. Depois de confiar na CA, o erro desaparece sem mudar código.

> Se trocar `LAN_HOST`/`LAN_PORT`, ajuste também `CORS_ORIGIN` e `APP_URL`
> (o overlay deriva ambos dessas variáveis, mas valores explícitos têm
> precedência). Certifique-se de liberar TCP/5000 no firewall da LAN.
> Este modo é para rede interna confiável; sem domínio não há Let's Encrypt.

---

## 7. Swagger (apenas em desenvolvimento)

O backend expõe Swagger em **`/api/swagger`** quando `SWAGGER_ENABLED=true`.
**Em produção deixe desativado** (`SWAGGER_ENABLED=false` ou indefinido) —
expor a documentação de API interna aumenta a superfície de ataque.

No `docker-compose.local.yml` o Swagger vem habilitado (dev); no `docker-compose.yml`
e `docker-compose.prod.yml` ele vem desligado por padrão.

---

## 8. Escala e limites

Os recursos por container estão definidos no compose:

| Serviço | Limite | Reserva |
|---|---|---|
| backend | 2 GB / 1.0 vCPU (prod.yml: 2 vCPU) | 512 MB / 0.5 vCPU |
| frontend | 512 MB / 0.5 vCPU | 128 MB / 0.1 vCPU |
| caddy | 256 MB / 0.25 vCPU | 64 MB / 0.05 vCPU |

**Quando considerar escala (roadmap v1.3):**
>
- > 500 usuários simultâneos → avaliar migração SQLite → PostgreSQL
  (estimativa 2-3 semanas; ver `docs/auditoria/ROADMAP.md` seção 3).
- Cache de configurações/permissões → subir Redis e setar `cache.redis-enabled=true`
  - `cache.redis-url` (backend já tem `@keyv/redis` + fallback in-memory).
- Volume de uploads > 100 GB → avaliar storage S3/MinIO (v1.4, `S3UploadRepository`).

### 8.1 Limites de runtime conhecidos

| Limite | Valor | Onde ajustar |
|---|---|---|
| Tamanho máximo por share | 50 GB (default 1 GB) | `share.maxSize` (config UI) |
| Tamanho máximo por arquivo | default config | `share.maxFileSize` |
| Tamanho do chunk de upload | 10 MB | `share.chunkSize` |
| Limite de rate (edge) | 100 req/10s/IP | `Caddyfile.prod` zona `dynamic` |
| Limite de rate (auth) | 10 req/60s/IP | `Caddyfile.prod` zona `auth` |
| Tamanho de body do Caddy | ilimitado (stream) | — |

---

## 9. Upgrade de versão

```bash
# 1. Backup antes do upgrade (ver docs/operacional/BACKUP_RESTORE.md)
docker run --rm -v controle-share-videos-backend-data:/data:ro \
  -v "$PWD/backup:/backup" alpine tar czf /backup/db-$(date +%F).tgz -C /data .

# 2. Baixar a nova versão
git pull --ff-only origin main

# 3. Rebuild e subida (migrações rodam no boot do backend)
docker compose up -d --build

# 4. Acompanhar healthcheck
watch -n5 'docker ps --filter name=controle-share-videos --format "{{.Names}}: {{.Status}}"'
# Saia com Ctrl+C

# 5. Revalidar endpoints
docker exec controle-share-videos-backend curl -fs http://127.0.0.1:8080/api/health
```

Migrações do Prisma são aplicadas automaticamente no boot do backend
(`prisma migrate deploy` no `scripts/docker/entrypoint.sh`). Caso o schema
tenha mudado, o seed idempotente (`user.seed.ts`, `config.seed.ts`) atualiza
o admin e as configs sem sobrescrever dados de usuários/shares.
A senha do admin **não é mais reescrita a cada boot**: se ela foi trocada em
`Trocar senha`, ela permanece válida após deploys/restarts. Para forçar a
senha do secret (`scripts/secrets/admin_password`) sobre a conta existente —
por exemplo, ao rodar uma rotação do secret — suba uma única vez com
`ADMIN_PASSWORD_RESET=1` e remova a variável depois:

```bash
ADMIN_PASSWORD_RESET=1 docker compose -f docker-compose.prod.yml \
  -f docker-compose.lan-prod.yml up -d --force-recreate backend
```

Sem essa variável, uma senha personalizada nunca é sobrescrita pelo seed.

### 9.1 Rollback

Se a nova versão apresentar problema:

```bash
git checkout <commit-anterior>
docker compose up -d --build
# Se a migração do Prisma foi "para cima" e não tem down(), restaurar backup:
docker compose down
docker run --rm -v controle-share-videos-backend-data:/data \
  -v "$PWD/backup:/backup" alpine sh -c "rm -rf /data/* && tar xzf /backup/db-<data>.tgz -C /data"
docker compose up -d
```

> ⚠️ O rollback **restaura o banco**, descartando shares criados após o
> backup. Programe o upgrade em janela de baixo uso.

---

## 10. Reinício e parada

```bash
# Parar mantendo dados
docker compose down

# Parar e APAGAR volumes (atenção: apaga o banco SQLite)
docker compose down -v

# Reiniciar um serviço específico
docker compose restart backend

# Recriar sem rebuild (aplica mudanças no compose/Caddyfile)
docker compose up -d --force-recreate
```

---

## 11. Troubleshooting comum

| Sintoma | Causa provável | Ação |
|---|---|---|
| `ADMIN_PASSWORD is required` no boot | `.env` sem a variável | Criar `.env` (ver §3.3) |
| Caddy não emite certificado | DNS não aponta para o host | `dig +short <DOMAIN>` e corrigir DNS |
| 401 em massa após reinício | `JWT_SECRET` mudou | Revalidar `.env` e avisar usuários para logar de novo |
| Backend `unhealthy` | DB locked / disco cheio | `docker logs backend` + ver RUNBOOKS.md |
| Frontend `unhealthy` | porta 3333 não responde | `docker logs frontend` e ver healthcheck |
| `502 Bad Gateway` | backend reiniciando | `docker logs backend -f`, aguardar `start_period: 120s` |
| Swagger exposto em prod | `SWAGGER_ENABLED=true` | Remover/zerar a variável (ver §7) |

Mais cenários em `docs/operacional/RUNBOOKS.md`.

---

## 12. Referências

- `README.md` — visão geral e variantes do compose
- `docs/operacional/MONITORAMENTO.md` — healthchecks, logs, alertas
- `docs/operacional/BACKUP_RESTORE.md` — procedimentos de backup/restauração
- `docs/operacional/RUNBOOKS.md` — resposta a incidentes
- `docs/auditoria/SECURITY_REPORT.md` — hardening de segurança (nota 9.0/10)
- `docs/auditoria/ROADMAP.md` — escala (v1.2/v1.3) e backlog
- `reverse-proxy/Caddyfile.prod` — referência autoritativa do proxy
