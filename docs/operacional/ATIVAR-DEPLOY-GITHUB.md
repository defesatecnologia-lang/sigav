# ATIVAR-DEPLOY-GITHUB — Deploy automático via GitHub Actions

> Runbook passo a passo para habilitar o job **`Deploy (produção)`** do
> workflow `CI` (`.github/workflows/ci.yml`).
> Versão do documento: 1.0 · Criado em 2026-11-07

---

## 1. Como o deploy funciona

O deploy é **opt-in**: só executa quando todas as condições abaixo são
verdadeiras.

1. O evento é um **push na branch `main`** (branches `fix/*` não fazem deploy).
2. A variável de repositório **`DEPLOY_ENABLED`** existe e vale exatamente
   `true`.
3. Os jobs `Backend`, `Frontend`, `E2E (Playwright)`, `Build Docker Images` e
   `Publish Images (GHCR)` terminaram com sucesso.
4. Os **4 secrets** de deploy existem e são válidos.

Fluxo resumido:

```text
push na main
   └─ CI: backend + frontend + e2e + build docker (+ Trivy)
        └─ publish-images (GHCR): backend e frontend tagueados com o SHA
             └─ Deploy (produção)  [environment: production]
                  └─ SSH no servidor
                       └─ scripts/deploy/deploy_sigav.sh (DEPLOY_MODE=image)
                            ├─ backup pré-deploy (RUN_BACKUP=1)
                            ├─ git fetch + checkout do SHA deployado
                            ├─ docker compose pull   ← imagens já compiladas
                            ├─ docker compose up -d
                            ├─ healthcheck do backend
                            └─ rollback automático em caso de falha
```

### Imagens Docker (por que o deploy ficou rápido)

Antes o deploy **compilava tudo no servidor** a cada push (`docker compose
build` no host): pacote shared, build de produção do Next.js, build do Nest e
módulos nativos (better-sqlite3/argon2 via node-gyp) — dezenas de minutos.

Agora o job **`publish-images`** (só em push na `main`, depois do build e do
Trivy) publica no GHCR:

| Imagem | Target do Dockerfile | Tags |
|---|---|---|
| `ghcr.io/<org>/<repo>-backend` | `runner` (Nest + Next + Caddy interno) | `<sha-do-commit>`, `latest` |
| `ghcr.io/<org>/<repo>-frontend` | `frontend-runner` (Next standalone) | `<sha-do-commit>`, `latest` |

Os `docker-compose.prod.yml` referenciam essas imagens
(`image: ghcr.io/...-backend:${SIGAV_IMAGE_TAG:-latest}`) e o script de deploy
exporta `SIGAV_IMAGE_TAG` com o **SHA completo do commit** — deploy e rollback
são sempre imutáveis. O `build:` continua no compose como **fallback**:
`DEPLOY_MODE=build` no script, ou `docker compose build` no host.

- O repositório é **público** → `docker compose pull` no servidor não precisa de
  credencial. Se um dia os pacotes ficarem privados, defina `GHCR_USER` /
  `GHCR_TOKEN` em `/etc/default/sigav-deploy` (o script faz login e logout no
  registry).
- As imagens são publicadas em **linux/amd64**. Em host ARM64, habilite
  multi-arch no job (comentário no workflow) — o build do CI fica mais lento.

O job usa `environment: production`. Isso permite adicionar regras de proteção
(ex.: aprovação manual) em **Settings → Environments → production**.

---

## 2. Pré-requisitos no servidor

Execute os passos desta seção **no servidor de produção**.

### 2.1 Usuário de deploy

Recomenda-se um usuário dedicado (ex.: `deploy`), sem login interativo
necessário.

```bash
sudo useradd --create-home --shell /bin/bash deploy
sudo usermod -aG docker deploy
```

> Após adicionar ao grupo `docker`, o usuário precisa de uma **nova sessão
> SSH** para o grupo valer.

Valide o acesso ao Docker:

```bash
sudo -u deploy docker compose version
```

Saída esperada: versão do Docker Compose v2.

### 2.2 Repositório no caminho esperado

O workflow usa por padrão:

```text
/opt/controle-share-videos-v1.0
```

Crie o diretório e clone o repositório como o usuário `deploy`:

```bash
sudo mkdir -p /opt/controle-share-videos-v1.0
sudo chown -R deploy:deploy /opt/controle-share-videos-v1.0
sudo -u deploy git clone https://github.com/elciomsantos/controle-share-videos.git \
  /opt/controle-share-videos-v1.0
```

> Se o repositório for privado, o servidor também precisa de credencial de
> leitura (deploy key ou token) para o `git fetch` do script.

Garanta que o Git aceita o diretório:

```bash
sudo -u deploy git -C /opt/controle-share-videos-v1.0 status
```

Se aparecer `detected dubious ownership`, corrija o dono ou registre:

```bash
sudo -u deploy git config --global --add safe.directory \
  /opt/controle-share-videos-v1.0
```

### 2.3 Identificar o compose usado pelo sistema

O script de deploy usa **`docker-compose.prod.yml`** por padrão. Confirme qual
arquivo a stack em execução utiliza:

```bash
docker inspect controle-share-videos-backend \
  --format '{{ index .Config.Labels "com.docker.compose.project.config_files" }}'
```

- Retornou `docker-compose.yml` → produção padrão (backend/frontend/caddy com
  TLS via Caddy). Veja o ajuste na §4.
- Retornou `docker-compose.prod.yml` → produção Swarm com secrets externos e
  dados em disco local. O padrão do script já atende.

### 2.4 Testar o backup pré-deploy (obrigatório)

O script executa `scripts/backup.sh` antes do deploy (`RUN_BACKUP=1`). **Se o
backup falhar, o deploy é abortado por segurança.**

Teste manualmente com o mesmo usuário do deploy:

```bash
sudo -u deploy bash -c '
  cd /opt/controle-share-videos-v1.0
  BACKUP_DIR=/opt/app/backups \
  NODE_ENV=production \
  GPG_RECIPIENT="seu-email-ou-key-id" \
  ./scripts/backup.sh
'
```

O script exige no host:

- comando `sqlite3`;
- comando `gpg`;
- `GPG_RECIPIENT` definido quando `NODE_ENV=production`;
- caminho correto do banco em `DB_FILE` (padrão:
  `/mnt/sstv-sigav/controle-videos.db`).

> **Atenção (host × container):** em produção o banco fica em
> `/mnt/sstv-sigav/controle-videos.db` (`DATA_ROOT`). O
> `docker-compose.prod.yml` bind-monta o mesmo caminho no host e no container,
> então o `DB_FILE` padrão funciona no host. Já no `docker-compose.yml` os dados
> ficam em volume Docker nomeado (`backend-data`, dentro do container em
> `/opt/app/data`) e `/mnt/sstv-sigav` não existe nesse stack — nesse caso
> execute o backup via `docker exec` ou aponte `DB_FILE` para o volume. Veja a
> §4.3.

### 2.5 Criar a chave SSH de deploy

No seu computador (não no servidor de produção):

```bash
ssh-keygen -t ed25519 -a 100 -N "" \
  -C "github-actions-deploy" \
  -f ~/.ssh/gha-deploy
```

Isso gera:

- `~/.ssh/gha-deploy` — chave **privada** (vai para o secret `DEPLOY_SSH_KEY`);
- `~/.ssh/gha-deploy.pub` — chave **pública** (vai para o servidor).

Instale a chave pública no servidor:

```bash
ssh-copy-id -i ~/.ssh/gha-deploy.pub deploy@SEU_HOST
```

Alternativa sem `ssh-copy-id`:

```bash
cat ~/.ssh/gha-deploy.pub | ssh deploy@SEU_HOST '
  mkdir -p ~/.ssh &&
  chmod 700 ~/.ssh &&
  cat >> ~/.ssh/authorized_keys &&
  chmod 600 ~/.ssh/authorized_keys
'
```

Teste o login e o Docker com a chave:

```bash
ssh -i ~/.ssh/gha-deploy -o IdentitiesOnly=yes \
  deploy@SEU_HOST 'docker compose version'
```

O comando deve funcionar **sem pedir senha**.

---

## 3. Configurar no GitHub

Acesse o repositório no GitHub e vá em
**Settings → Secrets and variables → Actions**.

> **Erro comum:** criar um único secret/variable chamado `DEPLOY_PROD`
> contendo todos os valores. O workflow **não lê** esse nome. É preciso criar
> um item separado para cada nome abaixo.

### 3.1 Criar a variável

Aba **Variables** → **New repository variable**:

| Name | Value |
|---|---|
| `DEPLOY_ENABLED` | `true` |

`DEPLOY_ENABLED` é **variable**, não secret. O valor precisa ser exatamente
`true` (minúsculo).

### 3.2 Criar os 4 secrets

Aba **Secrets** → **New repository secret**. Crie uma entrada para cada nome:

| Name | Valor |
|---|---|
| `DEPLOY_HOST` | IP ou domínio do servidor, sem `http://` (ex.: `192.168.1.50`) |
| `DEPLOY_USER` | Usuário SSH de deploy (ex.: `deploy`) |
| `DEPLOY_PORT` | Porta SSH (ex.: `22`) |
| `DEPLOY_SSH_KEY` | Conteúdo completo da chave privada `~/.ssh/gha-deploy`, incluindo `BEGIN`/`END` |

Para o `DEPLOY_SSH_KEY`, copie o arquivo inteiro:

```bash
cat ~/.ssh/gha-deploy
```

### 3.3 Alternativa via GitHub CLI

```bash
REPO=elciomsantos/controle-share-videos

gh variable set DEPLOY_ENABLED --body true -R "$REPO"

gh secret set DEPLOY_HOST --body "SEU_HOST" -R "$REPO"
gh secret set DEPLOY_USER --body "deploy" -R "$REPO"
gh secret set DEPLOY_PORT --body "22" -R "$REPO"
gh secret set DEPLOY_SSH_KEY < ~/.ssh/gha-deploy -R "$REPO"
```

Para usar secrets no nível do environment `production` (em vez de repositório):

```bash
gh secret set DEPLOY_HOST --env production -R "$REPO"
```

Escolha **um** nível (repositório **ou** environment), não os dois.

### 3.4 Remover configuração antiga

Se existir um secret/variable `DEPLOY_PROD` criado por engano, remova:

```bash
gh variable delete DEPLOY_PROD -R "$REPO" 2>/dev/null || true
gh secret delete DEPLOY_PROD -R "$REPO" 2>/dev/null || true
```

### 3.5 Conferir os nomes cadastrados

```bash
gh variable list -R "$REPO"
gh secret list -R "$REPO"
```

O `DEPLOY_ENABLED` deve aparecer em **variables** e os quatro `DEPLOY_*` em
**secrets**.

---

## 4. Ajustes no workflow (conforme o servidor)

Os ajustes desta seção só são necessários se o servidor **não** usar os
padrões do script.

### 4.1 Compose diferente de `docker-compose.prod.yml`

O script `scripts/deploy/deploy_sigav.sh` usa por padrão
`docker-compose.prod.yml`. Se o servidor usa `docker-compose.yml`, edite o
step `Deploy via SSH` em `.github/workflows/ci.yml` e passe `COMPOSE_FILE` no
comando remoto:

```yaml
          ssh -i ~/.ssh/deploy_key \
            -o StrictHostKeyChecking=no \
            -o UserKnownHostsFile=/dev/null \
            -o ConnectTimeout=20 \
            -p "${DEPLOY_PORT:-22}" \
            "${DEPLOY_USER}@${DEPLOY_HOST}" \
            "APP_DIR='/opt/controle-share-videos-v1.0' \
             RUN_BACKUP=1 \
             TARGET_REF='${TARGET_REF}' \
             DEPLOY_MODE=image \
             COMPOSE_FILE='docker-compose.yml' bash -s" \
            < scripts/deploy/deploy_sigav.sh
```

### 4.2 Caminho do repositório diferente

O trecho `${APP_DIR:-/opt/controle-share-videos-v1.0}` é expandido **no runner
do GitHub**, onde `APP_DIR` não está definido; portanto, o valor sempre cai no
default. Para usar outro caminho, troque o literal no comando remoto:

```yaml
            "APP_DIR='/opt/controle-share-videos-v1.0' RUN_BACKUP=1 ..."
```

### 4.3 Backup incompatível com o compose padrão

Se o backup da §2.4 não funcionar com o volume Docker padrão, você tem duas
opções:

1. **Ajustar o backup** para apontar para o banco correto (`DB_FILE`/`DATA_DIR`)
   e garantir `GPG_RECIPIENT` no ambiente do deploy; ou
2. **Desativar o backup automático** no workflow, trocando `RUN_BACKUP=1` por
   `RUN_BACKUP=0` e mantendo o backup por rotina externa.

> A opção 2 reduz a segurança do deploy. Prefira corrigir o backup.

Para levar `GPG_RECIPIENT` ao servidor via GitHub, crie o secret
`GPG_RECIPIENT` e acrescente ao comando remoto:

```yaml
            "APP_DIR='...' RUN_BACKUP=1 TARGET_REF='${TARGET_REF}' \
             DEPLOY_MODE=image \
             GPG_RECIPIENT='${{ secrets.GPG_RECIPIENT }}' bash -s"
```

Depois de qualquer alteração no workflow, faça merge na `main` para o job usar
a nova versão.

---

## 5. Primeiro deploy de teste

O job só roda em push na `main`. Escolha uma das opções.

### Opção A — merge de uma branch (recomendado)

1. Abra um Pull Request de `fix/proximas-correcoes` para `main`.
2. Aguarde o CI ficar verde.
3. Faça o merge.
4. Acompanhe em **Actions → CI → execução do merge → Deploy (produção)**.

### Opção B — commit vazio na `main` (teste rápido)

```bash
git switch main
git pull --ff-only origin main
git commit --allow-empty -m "ci: valida deploy automatico"
git push origin main
```

> Isso dispara o pipeline completo e o deploy. Use apenas quando o servidor já
> estiver com os pré-requisitos concluídos.

### Opção C — executar o script manualmente no servidor

Serve para validar o script, mas **não** testa a configuração do GitHub.
Basta executá-lo sem variáveis:

```bash
cd /opt/controle-share-videos-v1.0
./scripts/deploy/deploy_sigav.sh
```

O padrão faz `git fetch --prune origin`, deploya `origin/main`, usa
`docker-compose.prod.yml` e executa o backup pré-deploy. Se o host usar outro
compose, defina apenas `COMPOSE_FILE=docker-compose.yml` antes de rodar.
Como o backup é obrigatório por padrão, defina `GPG_RECIPIENT` uma vez em
`/etc/default/sigav-deploy` (`GPG_RECIPIENT=chave-ou-email`) — o script carrega
esse arquivo automaticamente; variáveis já exportadas têm precedência (§2.4).

Para host sem domínio, configure o mesmo arquivo com o overlay LAN (sem passar
nada na hora de rodar):

```bash
# /etc/default/sigav-deploy
GPG_RECIPIENT=chave-ou-email
COMPOSE_FILES="docker-compose.prod.yml docker-compose.lan-prod.yml"
LAN_HOST=10.10.10.153
LAN_PORT=5000
```

O log do deploy mostra os compose files usados; a validação externa é
`curl -kfsS https://10.10.10.153:5000/api/health` (DEPLOY.md §6.4).

---

## 6. Verificar o deploy

No GitHub, confirme que o job **`Deploy (produção)`** ficou verde. Se ele
aparecer como *skipped*, veja a §8.

No servidor:

```bash
cd /opt/controle-share-videos-v1.0
git log -1 --oneline
docker compose ps
docker exec controle-share-videos-backend \
  curl -fs http://127.0.0.1:8080/api/health
```

Resultados esperados:

- o commit exibido é o SHA que disparou o deploy;
- containers `backend`, `frontend` e `caddy` em `running`/`healthy`;
- `/api/health` responde `OK`.

Logs em caso de problema:

```bash
docker compose logs --tail=200 backend
```

---

## 7. Rollback

O script faz rollback automático quando `pull`, `up` ou o healthcheck falham.
No modo imagem (default) o rollback também é por imagem: volta para a tag do
SHA anterior. Códigos de saída:

| Código | Significado |
|---|---|
| `0` | deploy concluído com sucesso |
| `1` | falha antes do checkout/pull (nada foi alterado) |
| `2` | deploy falhou e o rollback foi executado |

Rollback manual (modo imagem, default):

```bash
cd /opt/controle-share-videos-v1.0
DEPLOY_MODE=image SIGAV_IMAGE_TAG=<sha-completo-anterior> \
  TARGET_REF=<sha-completo-anterior> ./scripts/deploy/deploy_sigav.sh
```

Rollback manual (modo build — compila no host):

```bash
cd /opt/controle-share-videos-v1.0
DEPLOY_MODE=build TARGET_REF=<sha-anterior> ./scripts/deploy/deploy_sigav.sh
```

> Após um deploy automático, o repositório fica em **detached HEAD** no SHA
> deployado. Para voltar à `main`, use
> `git checkout main && git pull --ff-only origin main`.

Se a migração do Prisma for incompatível, restaure o backup conforme
`docs/operacional/BACKUP_RESTORE.md`.

---

## 8. Troubleshooting

| Sintoma | Causa provável | Correção |
|---|---|---|
| Job `Deploy (produção)` não aparece | `DEPLOY_ENABLED` ausente ou diferente de `true` | Criar a variable com valor exato `true` |
| Job aparece como *skipped* | Push não foi na `main`, ou a variável não está `true` | Verificar branch e variable |
| `Permission denied (publickey)` | Chave privada errada, usuário errado, chave pública não instalada ou porta incorreta | Refazer §2.5 e conferir `DEPLOY_HOST`/`DEPLOY_USER`/`DEPLOY_PORT` |
| `ssh: connect ... timed out` | Firewall, porta fechada ou DNS incorreto | Liberar a porta SSH e testar com `ssh -p PORTA` |
| `permission denied ... docker.sock` | Usuário fora do grupo `docker` ou sessão antiga | `usermod -aG docker deploy` e abrir nova sessão |
| `detected dubious ownership` | Dono do diretório diferente do usuário do deploy | Ajustar `chown` ou `safe.directory` (§2.2) |
| `backup pré-deploy falhou` | `sqlite3`/`gpg` ausente, `GPG_RECIPIENT` vazio ou `DB_FILE` errado | Corrigir §2.4 antes de reativar |
| `no such file or directory: docker-compose.prod.yml` | Compose errado para o servidor | Ajustar `COMPOSE_FILE` (§4.1) |
| `pull falhou — fallback para build local` no log do deploy | Imagem do SHA ainda não publicada (job `publish-images` não rodou), GHCR inacessível ou — se os pacotes forem privados — falta de credencial | Conferir o job `publish-images` no run; para pacotes privados, `GHCR_USER`/`GHCR_TOKEN` em `/etc/default/sigav-deploy`; para forçar build: `DEPLOY_MODE=build` |
| `unauthorized: authentication required` no `docker compose pull` | Repositório/pacotes privados e host sem credencial | Configurar `GHCR_USER`/`GHCR_TOKEN` (§1) |
| `no matching manifest for linux/amd64` | Host com arquitetura diferente da publicada (ex.: ARM64) | Habilitar multi-arch no job `publish-images` (comentário no workflow) |
| `dependency failed to start` / `unhealthy` | Aplicação não subiu | Ver `docker compose logs`; o script executa rollback (exit `2`) |
| Deploy não inicia mesmo com CI verde | Algum job da cadeia (`backend`, `frontend`, `e2e`, `docker-build`, `publish-images`) falhou | Corrigir o job vermelho primeiro |

---

## 9. Checklist final

- [ ] Usuário `deploy` criado e no grupo `docker`
- [ ] Repositório clonado em `/opt/controle-share-videos-v1.0`
- [ ] Compose do servidor identificado (§2.3)
- [ ] Backup pré-deploy testado com sucesso (§2.4)
- [ ] Chave SSH de deploy criada e testada sem senha (§2.5)
- [ ] Variable `DEPLOY_ENABLED=true` criada
- [ ] Secrets `DEPLOY_HOST`, `DEPLOY_USER`, `DEPLOY_PORT`, `DEPLOY_SSH_KEY` criados
- [ ] `DEPLOY_PROD` antigo removido
- [ ] Workflow ajustado ao compose/caminho do servidor, se necessário (§4)
- [ ] Primeiro deploy de teste concluído (§5)
- [ ] Healthcheck validado no servidor (§6)

---

## 10. Referências

- `.github/workflows/ci.yml` — definição do job `Deploy (produção)`
- `scripts/deploy/deploy_sigav.sh` — script executado no servidor
- `scripts/backup.sh` — backup pré-deploy
- `docs/operacional/DEPLOY.md` — implantação e upgrade manual
- `docs/operacional/BACKUP_RESTORE.md` — backup e restore
- `docs/operacional/HOST-PROVISIONING-ONPREMISE.md` — provisionamento do host
