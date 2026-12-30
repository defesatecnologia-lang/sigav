# ESPECIFICAÇÃO TÉCNICA E PLANO DE EXECUÇÃO

## Evolução do Certificado de Autenticidade — SIGAV

**Versão:** 1.1  
**Status:** Requisitos aprovados — decisões de implementação fechadas na §2.1  
**Implementação:** Sprints 1–5 entregues (código + testes); pendências operacionais: definir `CERTIFICATE_HMAC_SECRET` no ambiente, homologação com FFprobe/etiquetas reais e ICP-Brasil (fase futura, §2)  
**Sistema:** SIGAV — Sistema Integrado de Gestão e Compartilhamento de Vídeos  
**Órgão:** Secretaria de Defesa Social

---

# 1. OBJETIVO

Evoluir o certificado de autenticidade do SIGAV para documentar a identificação institucional, a responsabilidade pelo compartilhamento, a origem da evidência audiovisual, os equipamentos envolvidos, os dados técnicos do arquivo e os mecanismos de verificação de integridade e autenticidade.

O certificado deverá permitir identificar:

1. Quem é a instituição responsável.
2. Quem realizou o compartilhamento.
3. De qual servidor e equipamento veio a gravação.
4. Qual câmera ou dispositivo originou a evidência.
5. Quando e como ocorreu a extração.
6. Qual é o hash original e o hash recebido pelo SIGAV.
7. Se houve alterações no arquivo após o recebimento.
8. Se o certificado é autêntico e pode ser validado.

# 2. DECISÕES FUNCIONAIS APROVADAS

| Requisito | Definição |
|---|---|
| Proprietário | Secretaria de Defesa Social |
| E-mail | defesa.social@londrina.pr.gov.br |
| SISema | Sistema do Servidor das Câmeras (onde as imagens são gravadas); dados informados por compartilhamento (§4.2) |
| Origem por compartilhamento | Uma única origem |
| Cadastro da origem | Manual pelo operador |
| Assinatura inicial | HMAC |
| Evolução da assinatura | ICP-Brasil |
| Identificação do responsável | Usuário autenticado no SIGAV |

**Regra:** cada compartilhamento deverá representar uma única origem da evidência. Não implementar múltiplas câmeras ou dispositivos por compartilhamento nesta versão.

## 2.1. Decisões fechadas (v1.1) — prevalecem sobre trechos conflitantes

- **E-mail institucional:** `defesa.social@londrina.pr.gov.br` (confirmado).
- **Órgão:** `Secretaria de Defesa Social` — sem o complemento "de Londrina", para caber na linha do cabeçalho mantendo o tamanho da fonte. Manter a segunda linha atual (`Guarda Municipal de Londrina`) e os brasões já existentes no PDF.
- **Dois servidores distintos, sempre rotulados:** (i) **Servidor SIGAV** — onde o sistema roda e o certificado é gerado (plataforma/`hostname` atuais de "Dados do sistema", renomeados conforme a §8); (ii) **Servidor das Câmeras** — onde as imagens são gravadas, com dados informados por compartilhamento (§4.2/§4.3). Nunca exibir o servidor SIGAV como origem da evidência.
- **SISema:** é o sistema que roda no Servidor das Câmeras. Seus dados (nome do servidor, hostname/IP, número de série, versão e informações técnicas disponíveis) são os campos `sourceServer*` **por compartilhamento** — não há chaves globais `certificate.sisema.*` duplicando esses dados (§4.1/§4.2).
- **Falha do certificado não bloqueia o compartilhamento** (comportamento atual preservado): erro de FFprobe, PDF ou HMAC é logado, registrado em auditoria e o share conclui sem certificado. **Divergência de hash também não bloqueia**: o certificado é emitido com o status `DIVERGENTE` em destaque e evento de custódia — nunca ignorada silenciosamente.
- **Correção pós-conclusão:** a v1 não permite corrigir a origem após a conclusão do share (correção operacional = novo compartilhamento). A trava é aplicada no backend (§6.2), não apenas na interface.

# 3. ARQUITETURA FUNCIONAL

O fluxo esperado será:

1. Operador seleciona o vídeo para compartilhamento.
2. Informa os dados da origem da evidência.
3. Informa os dados do servidor SISema.
4. SIGAV valida os campos obrigatórios.
5. Na conclusão, o SIGAV coleta os metadados técnicos com FFprobe **sobre o arquivo como recebido** (antes do embed) e calcula o SHA-256 recebido, comparando-o com o hash declarado na origem (§5.2).
6. O embed de metadados no vídeo (fluxo atual) só ocorre depois dessa coleta; em seguida o SIGAV calcula o SHA-256 final do arquivo entregue.
7. Sistema registra os eventos de custódia.
8. CertificateService gera o PDF (serviço de conteúdo do PDF separado do serviço criptográfico, §6.3).
9. Sistema calcula a assinatura HMAC e persiste o registro do certificado (§5.4).
10. Certificado recebe identificador único persistido e QR Code com a URL pública de validação (§9).
12. Documento fica disponível para consulta e validação.

# 4. ESPECIFICAÇÃO DOS DADOS

## 4.1. Configuração institucional

Criar a categoria `certificate` no mecanismo de configuração existente.

Chaves iniciais (apenas estas duas):

- `certificate.organization` = `Secretaria de Defesa Social`
- `certificate.organizationEmail` = `defesa.social@londrina.pr.gov.br`

Não criar chaves globais `certificate.sisema.*`: os dados do Servidor das Câmeras/SISema variam por evidência e são informados por compartilhamento (§4.2).

Informações institucionais iniciais:

- Organização: Secretaria de Defesa Social.
- E-mail: defesa.social@londrina.pr.gov.br.

A edição dessas informações usa a tela genérica de configuração já existente — nenhuma tela nova: basta registrar a categoria `certificate` no frontend (§6.1).

## 4.2. Informações SISema

O certificado deverá apresentar uma seção **Servidor das Câmeras (SISema)** — o servidor onde as imagens são gravadas, distinto do Servidor SIGAV que gera o certificado (§2.1). Os dados são informados pelo operador por compartilhamento e persistidos nos campos `sourceServer*` da §4.3:

- Nome do servidor (`sourceServerName`) — obrigatório se a seção de origem for iniciada.
- Endereço/hostname/IP (`sourceServerAddress`) — quando aplicável.
- Número de série do servidor (`sourceServerSerialNumber`) — quando disponível.
- Versão do sistema/SISema (`sourceServerVersion`) — quando disponível.
- Outras informações técnicas disponíveis constam no campo livre de descrição do compartilhamento, sem campo estruturado nesta versão.

Não confundir, em nenhum campo ou rótulo, o Servidor das Câmeras/SISema com o Servidor SIGAV. A consulta pública de validação (§9) não expõe nenhum destes dados.

## 4.3. Dados da origem da evidência

Adicionar ao modelo `Share`:

**Servidor de origem**

- `sourceServerName`
- `sourceServerAddress`
- `sourceServerSerialNumber`
- `sourceServerVersion`

**Câmera**

- `cameraId`
- `cameraName`
- `cameraLocation`
- `cameraChannel`

**Dispositivo de gravação**

- `recorderType`
- `recorderManufacturer`
- `recorderModel`
- `recorderVersion`
- `recorderSerialNumber`
- `recorderAddress`
- `recorderChannel`

Tipos aceitos: DRV, DVR, NVR e CÂMERA. Os campos do dispositivo de gravação são de **preenchimento manual pelo operador** e só se aplicam quando `recorderType` = DRV, DVR ou NVR: número de série **e** versão (firmware/sistema do dispositivo, conforme exibida na etiqueta ou na tela do equipamento) são obrigatórios (§6.2).

**Dados da extração**

- `extractionOperatorName`
- `extractionAt`
- `extractionTool`

O hash SHA-256 declarado na origem **não** fica no `Share`: ele é por arquivo e fica no `File` (§5.2), informado no item de upload de cada arquivo, pois um compartilhamento pode conter vários arquivos com hashes distintos mesmo tendo uma única origem.

Os campos deverão ser armazenados como dados históricos do compartilhamento, sem dependência de cadastros externos.

## 4.4. Dados técnicos do arquivo

Utilizar o FFprobe para coletar:

- Codec de vídeo.
- Codec de áudio, quando disponível.
- Resolução.
- Duração.
- FPS.
- Tamanho.
- Formato.
- Data de criação, quando disponível.
- Metadados técnicos disponíveis.

Persistir os resultados associados ao arquivo em `File.technicalMetadata` (JSON) com um status da coleta (`OK`/`NAO_APLICAVEL`/`FALHA`). Regras:

- A coleta roda sobre o arquivo **como recebido, antes** do embed de metadados (§3) — depois do embed, os metadados descrevem o arquivo do SIGAV, não a origem.
- FFprobe aplica-se apenas a áudio/vídeo. Para os demais arquivos (inclusive imagens), `technicalMetadata` registra somente o que já existe no `File` (extensão, MIME, tamanho) e o status é `NAO_APLICAVEL` — o certificado nunca afirma metadados técnicos inexistentes.
- Falha do FFprobe não bloqueia a conclusão (§2.1): status `FALHA`, motivo em log/auditoria, seção técnica do certificado exibindo apenas os dados cadastrais do arquivo.

# 5. ALTERAÇÕES NO BANCO DE DADOS

## 5.1. Modelo Share

Criar migration aditiva com os novos campos de origem.

Todos os campos deverão ser anuláveis para preservar compatibilidade com compartilhamentos antigos.

Não alterar ou excluir dados existentes.

## 5.2. Modelo File

Adicionar os dados técnicos do arquivo e os seguintes campos de integridade:

O certificado trabalha com **três hashes distintos**, que nunca devem ser confundidos nos rótulos:

- `File.sha256` (existente) — SHA-256 do arquivo **como recebido** pelo SIGAV, calculado antes do embed. É o hash comparado com o declarado.
- `sourceSha256` — SHA-256 **declarado na origem**, informado pelo operador no item de upload de cada arquivo (opcional).
- `finalSha256` — SHA-256 do arquivo **entregue** ao destinatário, após o embed de metadados no vídeo (apenas para vídeo; `null` nos demais). É o hash conferível por quem baixa o arquivo e o que o QR de validação referencia.
- `hashComparisonStatus` — resultado da comparação `sourceSha256` × hash recebido: `CONFIRMADO`, `DIVERGENTE` ou `NAO_INFORMADO` (sem hash declarado).
- `hashVerifiedAt` — data/hora da comparação.
- `technicalMetadata` (JSON) + status da coleta FFprobe (§4.4).

A comparação deverá apresentar três situações:

- CONFIRMADO: hashes coincidentes.
- DIVERGENTE: hashes diferentes.
- NÃO INFORMADO: não existe hash original fornecido.

Não apresentar integridade confirmada quando não houver hash original para comparação.

## 5.3. Modelo EvidenceCustodyEvent

Criar novo modelo para registrar eventos de custódia.

Campos previstos:

- `id`
- `fileId`
- `shareId` (desnormalizado para consulta do histórico do compartilhamento)
- `sequence` — ordem do evento **por arquivo** (começa em 1), atribuída na inserção dentro da mesma transação que calcula o hash encadeado; é ela que torna o encadeamento determinístico sob concorrência
- `eventType`
- `actorId` — FK anulável para `User` com `onDelete: SetNull` (excluir um usuário nunca apaga a custódia); `null` para eventos declarados sem usuário identificável
- `actorName` — snapshot do nome do ator no momento do evento
- `occurredAt` — quando o evento ocorreu (declarado, nos eventos pré-upload)
- `createdAt` — quando o evento foi registrado no SIGAV (sempre do servidor)
- `description`
- `sourceSnapshot` (JSON) — fotografia dos dados de origem/dispositivo pertinentes ao evento
- `fileSha256` — hash do arquivo aplicável ao evento (o recebido, quando houver)
- `previousEventHash`
- `eventHash`
- `metadata` (JSON)

Eventos:

- EXTRAÇÃO
- LACRE
- TRANSFERÊNCIA
- UPLOAD
- CERTIFICADO_GERADO
- CERTIFICADO_VALIDADO (somente validação autenticada interna)
- CERTIFICADO_REVOGADO (somente administrador, §9)

Os registros deverão ser append-only, com encadeamento criptográfico e proteção contra alterações indevidas.

Regras dos eventos pré-upload (`EXTRAÇÃO`, `LACRE`, `TRANSFERÊNCIA`): são **declarados pelo operador** no formulário (§7) e materializados como eventos na conclusão do share, com `occurredAt` vindo dos dados informados e `createdAt` do registro. O sistema não afirma ter verificado essas etapas (§10). `CERTIFICADO_VALIDADO` registra apenas validação autenticada interna; a consulta pública via QR **não** gera evento de custódia. Append-only é garantido na camada de serviço: não existirão endpoints/métodos de edição ou exclusão de eventos.

## 5.4. Modelo CertificateRecord (registro do certificado emitido)

A assinatura, a versão e a revogação precisam de entidade própria — os campos de `Share`/`File` não bastam:

- `id` — identificador único do certificado (o mesmo do QR Code e do código de verificação impresso)
- `fileId` — único (um certificado vigente por arquivo); `shareId`
- `certificateVersion` — versão do modelo do certificado (ex.: `2`)
- `payloadVersion` — versão da serialização canônica do conteúdo assinado (§9)
- `signatureHmac` — assinatura calculada na emissão
- `keyVersion` — versão da chave HMAC utilizada
- `issuedAt`
- `revokedAt`, `revokedById`, `revocationReason` — preenchidos só na revogação (§9)

Certificados emitidos antes desta versão não têm registro: seus PDFs permanecem acessíveis (§12) e a validação online aplica-se aos registros criados a partir desta versão; o QR antigo (texto com o hash final) continua conferível offline (§8, rodapé).

## 6.1. Configuração

Atualizar (backend e frontend — a categoria precisa existir nos dois lados):

- `backend/prisma/seed/config.seed.ts` — novas chaves `certificate.organization` e `certificate.organizationEmail`
- `backend/src/config/config.service.ts` — entradas correspondentes no `ConfigTypeMap`
- `config.example.yaml` — espelho das chaves e da categoria
- `frontend/src/types/config.type.ts`
- `frontend/src/components/admin/configuration/ConfigurationTopNav.tsx` — incluir `certificate` na lista de categorias
- `frontend/src/pages/admin/config/[category].tsx` — mesma lista de categorias
- `frontend/src/utils/defaultConfig.util.ts` — fallback, se aplicável
- labels i18n `admin.config.certificate.*` em `frontend/src/i18n/translations/pt-BR.ts`

Adicionar suporte à categoria `certificate`. O `CertificateService` passa a receber `ConfigService`; nenhuma tela administrativa nova é criada.

## 6.2. Compartilhamento

Atualizar:

- `backend/src/share/dto/createShare.dto.ts`
- `backend/src/share/share.service.ts`
- `backend/prisma/schema.prisma`

Implementar validação condicional dos campos de origem, com esta matriz obrigatória:

| Situação | Campos obrigatórios |
|---|---|
| Qualquer campo de origem preenchido | `sourceServerName` (Servidor das Câmeras) |
| `recorderType` = DRV, DVR ou NVR | `recorderSerialNumber`, `recorderVersion`, `recorderAddress`, `cameraName`, `cameraLocation` |
| `recorderType` = CÂMERA | `cameraName`, `cameraLocation` (campos `recorder*` não se aplicam e são ignorados) |
| Qualquer `recorderType` informado | `extractionOperatorName`, `extractionAt` |

`cameraId`, `cameraChannel`, `recorderManufacturer`, `recorderModel` e `recorderChannel` permanecem opcionais; `recorderChannel` só se aplica a DRV/DVR/NVR (evita duplicar o canal da câmera quando o tipo é CÂMERA). Para DRV/DVR/NVR, `recorderVersion` (versão do firmware/sistema do dispositivo) é obrigatório junto com `recorderSerialNumber`, conforme a matriz acima. `sourceSha256` (§5.2) é opcional por arquivo. Sem nenhum campo de origem, o share conclui como hoje e o certificado omite as seções de origem/dispositivo — nunca as exibe vazias nem com "não informado" inventado.

A conclusão do compartilhamento deverá preservar um snapshot dos dados informados: os campos `sourceServer*`/`camera*`/`recorder*`/`extraction*` do `Share` tornam-se imutáveis a partir da conclusão — o serviço de atualização **rejeita** qualquer alteração desses campos em share concluído/travado (a trava é no backend, não só na interface; §2.1). A cópia histórica por evento fica em `EvidenceCustodyEvent.sourceSnapshot` (§5.3). Falhas de FFprobe/PDF/HMAC durante a conclusão seguem a política da §2.1 (log + auditoria, share não bloqueado).

## 6.3. CertificateService

Arquivo principal:

`backend/src/certificate/certificate.service.ts`

Responsabilidades:

- Consultar configurações institucionais (`ConfigService`, §6.1).
- Recuperar informações do compartilhamento, dados da origem, hashes (§5.2) e metadados técnicos.
- Montar o conteúdo do certificado e o PDF.
- Persistir o `CertificateRecord` (§5.4) e disponibilizar informações para validação/revogação.

Separar a geração do conteúdo PDF da implementação criptográfica, evitando concentrar todas as responsabilidades em um único método:

- **Conteúdo/PDF** (`CertificateService`): monta os dados e renderiza o PDF; não conhece a chave.
- **Assinatura** (`CertificateSigningService`): serialização canônica do payload (§9), HMAC-SHA256, verificação e leitura da chave/versão do ambiente.
- **Validação** (`CertificateValidationService`): consulta pública (§9), validação autenticada interna e revogação — endpoints separados dos de compartilhamento, com a consulta pública sem autenticação e com rate limiting.

# 7. ALTERAÇÕES NO FRONTEND

Adicionar acordeão **Origem da evidência** nos seguintes componentes:

- `CreateUploadModalBody.tsx`
- `SimplifiedCreateUploadModal.tsx`
- `EditShareBody.tsx`

Campos de preenchimento:

1. Identificação do Servidor das Câmeras (SISema, §4.2).
2. Identificação da câmera.
3. Identificação do dispositivo de gravação — preenchimento **manual** pelo operador, condicional ao `recorderType` (§6.2): visível apenas para DRV/DVR/NVR, com número de série e versão (firmware/sistema) obrigatórios; campos `recorder*` ocultos quando o tipo é CÂMERA.
4. Dados do operador da extração, data (com o fuso `America/Sao_Paulo` indicado no rótulo) e ferramenta utilizada.
5. Os campos terão placeholders/exemplos de onde encontrar cada valor (etiqueta do DVR, tela do SISema) — a obrigação sem orientação gera dado errado, não dado ausente.

O hash declarado na origem **não** fica neste acordeão: ele é informado no item de upload de **cada arquivo** (campo opcional `sourceSha256` ao lado dos metadados do arquivo, §5.2), pois varia por arquivo. A validação visual replica a matriz do backend (§6.2) e mostra mensagens por campo.

Implementar validação visual e mensagens claras.

Os dados deverão ser editáveis antes da conclusão do compartilhamento.

Após a conclusão, qualquer alteração dos campos de origem é rejeitada pelo backend (§6.2) — não apenas oculta na interface. Nesta versão não há fluxo de correção pós-conclusão (§2.1): corrigir a origem significa emitir um novo compartilhamento. Correção administrativa com evento fica fora de escopo e, se um dia existir, exigirá endpoint próprio com permissão de administrador.

# 8. NOVO LAYOUT DO CERTIFICADO PDF

O documento deverá apresentar as seguintes seções:

**1. Identificação institucional**

- Secretaria de Defesa Social (valor de `certificate.organization`).
- E-mail institucional (valor de `certificate.organizationEmail`).

Os dados do SISema/Servidor das Câmeras aparecem na seção 4 (§4.2), nunca aqui como dado institucional fixo.

**2. Identificação do compartilhamento**

- Identificador.
- Data de geração.
- Responsável pelo compartilhamento — **nome de usuário apenas, sem e-mail pessoal** (o contato exibido é o institucional da seção 1).

**3. Identificação do arquivo**

- Nome.
- Formato.
- Tamanho.
- Duração.
- Informações técnicas.

**4. Identificação Origem**

- Nome do servidor das câmeras, endereço/hostname/IP, número de série e versão do sistema, quando informados (§4.2).
- Câmera: nome, ID, localização e canal, quando informados.

**5. Dispositivo de gravação** (omitida quando não aplicável; quando `recorderType` = CÂMERA, exibir apenas o tipo)

- Tipo.
- Fabricante.
- Modelo.
- Versão (firmware/sistema do dispositivo).
- Número de série.
- Endereço.
- Canal.

**6. Dados da extração**

- Operador.
- Data.
- Ferramenta.
- Hash SHA-256 declarado na origem (`sourceSha256`), quando informado.

**7. Integridade e custódia**

- Hash SHA-256 (origem) declarado na origem (se houver), `Hash SHA-256:` do arquivo como recebido pelo SIGAV (pré-embed) e `Hash final (pós-metadados):` do arquivo entregue (pós-embed, apenas vídeo) — §5.2; as duas últimas são as chaves do modelo anterior e devem ser mantidas. O certificado é sempre de página única: campos correlatos são fundidos em uma linha e a densidade é reduzida até caber em uma página A4.
- Resultado da comparação (declarado × recebido): `CONFIRMADO`, `DIVERGENTE` (em destaque) ou `NÃO INFORMADO`.
- Histórico dos eventos de custódia (tipo, data e ator) do arquivo.

**8. Autenticidade**

- Identificador do certificado (`CertificateRecord.id`, §5.4).
- Data de emissão.
- Código/assinatura HMAC registrada.
- QR Code com a URL pública de validação (§9).

O campo atualmente identificado como Servidor deverá ser renomeado para:

`Servidor SIGAV (geração do certificado)`

Isso evita confusão entre o servidor responsável pela geração do documento e o equipamento de origem da gravação.

**Rodapé obrigatório de verificação de hash** (integra a nota "Informativo" que estava avulsa no fim deste documento): instruir o destinatário a recalcular o SHA-256 do arquivo **baixado** (`sha256sum`/`shasum -a 256`/`Get-FileHash`) e conferí-lo com o hash final da seção 7 e com a validação on-line; explicar que os hashes declarado e recebido se conferem apenas via validação, pois o embed de metadados altera os bytes do vídeo entregue.

# 9. ASSINATURA E VALIDAÇÃO

## Etapa inicial — HMAC-SHA256

Implementar assinatura criptográfica utilizando chave secreta mantida exclusivamente no backend.

O conteúdo assinado deverá incluir:

- Identificador do certificado.
- Identificador do compartilhamento.
- Hash do arquivo.
- Dados institucionais.
- Dados da origem.
- Data de emissão.
- Versão do certificado.

O payload assinado é uma serialização canônica (JSON UTF-8, chaves em ordem fixa, datas em ISO-8601, campos nulos omitidos conforme regra única da `payloadVersion`) — **não** os bytes do PDF: mudança de layout não invalida a assinatura; mudança de conteúdo, sim. Armazenar o resultado da assinatura e a versão da chave utilizada no `CertificateRecord` (§5.4).

A chave deverá ficar fora do banco de dados e dos arquivos de configuração versionados, utilizando armazenamento seguro de segredos: variáveis `CERTIFICATE_HMAC_SECRET` e `CERTIFICATE_HMAC_KEY_VERSION` (padrão `1`) injetadas no backend, apenas nomeadas nos arquivos de exemplo/compose. Rotação: publicar nova versão pela variável; registros antigos continuam verificáveis enquanto a chave da sua versão estiver nos segredos do servidor; versão de chave desconhecida na validação retorna **erro**, nunca "válido". Sem segredo configurado, a emissão falha (§2.1) — jamais emitir com chave padrão.

A validação deverá recalcular o HMAC e comparar o resultado.

## QR Code

Criar endereço público ou institucional de validação: rota `GET /validar-certificado/:certificateId` (sem autenticação, com rate limiting), montada sobre o `APP_URL` já existente na configuração. O QR Code do PDF aponta para essa URL completa com o `CertificateRecord.id` (§5.4); certificados antigos mantêm o QR atual (texto com o hash final), conferível offline pelo rodapé da §8.

A consulta deverá informar:

- Certificado encontrado ou não encontrado.
- Identificador.
- Data de emissão.
- Situação da assinatura.
- Hash do arquivo registrado.
- Situação da integridade.
- Eventual revogação ou invalidação.

Não disponibilizar informações pessoais ou dados sensíveis da evidência na consulta pública: a resposta é uma lista branca com apenas os itens acima — sem nome do arquivo, sem responsável, sem Servidor das Câmeras/IP/serial/câmera e sem e-mail pessoal.

**Revogação:** somente administrador autenticado, via endpoint próprio (`PATCH` no registro do certificado), com motivo obrigatório (`revocationReason`); a partir daí a consulta retorna `REVOGADO`. Nesta versão a revogação não bloqueia o download do share/vídeo — bloqueia apenas a validade declarada do certificado. A consulta pública não gera evento de custódia (§5.3); a revogação gera evento `CERTIFICADO_REVOGADO` (acrescentar ao vocabulário da §5.3).

# 10. SEGURANÇA E PRESERVAÇÃO

Requisitos obrigatórios:

- Preservar os certificados já emitidos.
- Impedir alteração silenciosa dos dados de origem.
- Registrar todas as operações relevantes.
- Proteger a chave HMAC.
- Implementar encadeamento de hashes nos eventos de custódia.
- Restringir acesso às informações sensíveis.
- Registrar usuário e data das operações.
- Não expor e-mail pessoal do responsável no PDF (nome de usuário apenas) nem qualquer dado de origem (Servidor das Câmeras, IP, serial, câmera) na consulta pública (§8/§9) — a lista branca da resposta será testada.
- Não permitir que divergências de hash sejam ignoradas.
- Manter versões do modelo de certificado.
- Garantir que a validação não dependa exclusivamente do PDF.

A cadeia de custódia deverá registrar eventos e responsabilidades desde a extração documentada até as operações realizadas no SIGAV. O sistema não deverá afirmar que comprova etapas anteriores que não tenham sido efetivamente registradas ou verificadas.

# 11. PLANO DE EXECUÇÃO

## Sprint 0 — Preparação

- Revisar código existente.
- Mapear os pontos de integração.
- Coletar com a operação exemplos reais de etiquetas/telas do Servidor das Câmeras (SISema) e de DVR, para validar os placeholders do formulário (§7). As decisões de requisito já estão fechadas (§2.1) — esta sprint não tem pendência de definição.
- Documentar contratos da API.

**Critério de conclusão:** especificação técnica validada.

## Sprint 1 — Configuração e banco

- Implementar categoria certificate.
- Atualizar seed.
- Criar migrations.
- Atualizar interfaces e tipos.
- Implementar novos modelos.

**Critério de conclusão:** banco atualizado e configurações disponíveis.

## Sprint 2 — API e interface

- Implementar DTOs.
- Implementar validações.
- Atualizar serviços.
- Criar acordeão de origem.
- Atualizar formulários de criação e edição.

**Critério de conclusão:** dados de origem persistidos corretamente.

## Sprint 3 — Integridade e metadados (antes do PDF)

- FFprobe pré-embed com status por arquivo (§4.4).
- Três hashes por arquivo e comparação declarado × recebido (§5.2), incluindo o campo de upload por arquivo na interface.
- Política de falha/divergência da §2.1 aplicada à conclusão.

**Critério de conclusão:** dados técnicos e de integridade persistidos e testáveis antes de qualquer layout.

## Sprint 4 — Certificado PDF, assinatura e validação

- Reformular o layout da §8 (institucional por config; Servidor SIGAV rotulado; Servidor das Câmeras; dispositivo; três hashes; rodapé de verificação).
- Atualizar o comentário embutido no vídeo (sem e-mail pessoal do responsável).
- HMAC sobre payload canônico + persistência do `CertificateRecord` (§5.4/§9).
- QR Code com URL de validação, endpoint público de lista branca e revogação por administrador (§9).

**Critério de conclusão:** certificado emitido assinado, validável on-line e com hash conferível offline.

## Sprint 5 — Cadeia de custódia

- Implementar EvidenceCustodyEvent com `sequence` por arquivo e encadeamento criptográfico (§5.3).
- Materializar na conclusão os eventos declarados (EXTRAÇÃO/LACRE/TRANSFERÊNCIA) e registrar UPLOAD, emissão, validação interna e revogação.
- Espelhar emissão/revogação no `AuditLog` existente; o `DownloadLog` segue como trilha de downloads — a custódia não duplica essas trilhas.
- Proteger histórico (append-only na camada de serviço, sem endpoints de edição/exclusão).

**Critério de conclusão:** histórico de custódia rastreável.

## Sprint 6 — Testes e implantação

- Testes unitários.
- Testes de integração.
- Testes de migrations.
- Testes de geração PDF.
- Testes de assinatura.
- Testes de validação.
- Casos obrigatórios: share sem origem (seções omitidas); DVR completo; tipo CÂMERA; share multi-arquivo com hashes de origem distintos; `DIVERGENTE` e `NAO_INFORMADO`; arquivo não-vídeo/imagem; chave HMAC ausente e rotacionada; consulta pública sem dados pessoais/de origem e sem gerar evento; revogação; imutabilidade dos campos de origem após a conclusão; certificados antigos acessíveis.
- Homologação operacional.
- Documentação.

**Critério de conclusão:** versão aprovada para produção.

# 12. CRITÉRIOS DE ACEITAÇÃO

O desenvolvimento será considerado concluído quando:

1. O proprietário for apresentado como Secretaria de Defesa Social.
2. O e-mail institucional estiver correto.
3. Os dados do Servidor das Câmeras (SISema) forem apresentados quando informados, e o Servidor SIGAV aparecer apenas rotulado como geração do certificado (§8).
4. O responsável pelo compartilhamento permanecer identificado.
5. Os dados da origem estiverem registrados.
6. O dispositivo de gravação estiver identificado quando aplicável, incluindo número de série e versão preenchidos manualmente pelo operador — ambos obrigatórios para DRV/DVR/NVR, com a conclusão do share rejeitada sem eles.
7. O hash SHA-256 for calculado e registrado.
8. A divergência entre hashes for identificada.
9. Os metadados técnicos forem coletados.
10. A geração do certificado produzir uma assinatura HMAC válida.
11. O QR Code permitir consultar a autenticidade.
12. Os eventos de custódia forem registrados.
13. Certificados antigos permanecerem acessíveis.
14. Todos os testes automatizados forem aprovados.
15. Divergência de hash gerar certificado `DIVERGENTE` em destaque sem bloquear o share; falha de FFprobe/PDF/HMAC concluir o share com auditoria, sem certificado (§2.1).
16. A consulta pública de validação responder somente a lista branca da §9 (sem dados pessoais/de origem) e não criar eventos de custódia.
17. Alteração de campo de origem após a conclusão ser rejeitada pelo backend (teste automatizado).

# 13. ESTIMATIVA

| Etapa | Prazo estimado |
|---|---:|
| Preparação | 1–2 dias |
| Configuração e banco | 2–3 dias |
| API e interface | 3–5 dias |
| PDF | 3–4 dias |
| Integridade e assinatura | 4–6 dias |
| Cadeia de custódia | 3–5 dias |
| Testes e implantação | 3–4 dias |
| **Total** | **19–29 dias úteis** |

# 14. ESTRUTURA DE ENTREGA

Ao final, deverão existir:

- Código atualizado no backend.
- Frontend atualizado.
- Migrations e seeds.
- Novo modelo de custódia.
- Novo modelo `CertificateRecord` (assinatura, versão, revogação) e variáveis `CERTIFICATE_HMAC_*` documentadas apenas por nome, sem valores.
- Novo certificado PDF.
- Endpoint público de validação e revogação por administrador.
- Serviço de assinatura HMAC.
- Serviço de validação.
- QR Code.
- Testes automatizados.
- Documentação técnica.
- Manual operacional.
- Procedimento de homologação.

# Informativo

A verificação do hash pelo destinatário está especificada no rodapé obrigatório do certificado (§8) e na página de validação (§9) — não é uma entrega avulsa.

**RESULTADO FINAL ESPERADO**

O SIGAV deverá produzir um certificado de autenticidade que não se limite a identificar o arquivo compartilhado, mas que documente sua origem declarada, seus responsáveis, suas características técnicas, sua integridade e o histórico de operações registrado pelo sistema.

