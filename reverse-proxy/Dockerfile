# =============================================================================
# Caddy with the rate_limit plugin (INFRA-HIGH-01)
#
# The stock caddy:2.9-alpine image does not ship the `rate_limit` directive,
# so we rebuild Caddy with github.com/mholt/caddy-ratelimit via xcaddy.
#
# Supply chain hardening (PLANO_HARDENING_DOCKER item 7): base images pinned by
# digest (manifest multi-arch). Renovar via Renovate/Dependabot.
# =============================================================================
FROM caddy@sha256:1609bfce85bd4452a875e4d459f25e602c484b5a36e9c015511b5bdbd3539784 AS builder

# GOPROXY pode ser sobrescrito via build-arg (CADDY_GOPROXY) em redes onde
# proxy.golang.org/sum.golang.org falham intermitentemente via TLS
# (ex.: "tls: handshake failure" em ~metade das conexões do Go). O GOSUMDB
# permanece ligado: os hashes dos módulos são verificados contra o
# checksum database oficial independentemente do proxy usado.
ARG CADDY_GOPROXY=https://proxy.golang.org,direct
ENV GOPROXY=${CADDY_GOPROXY}

# Retry: os downloads de proxy.golang.org/sum.golang.org falham
# intermitentemente ("tls: handshake failure"); os caches preservam
# o já baixado entre tentativas e builds (mesmo padrão do npm).
RUN --mount=type=cache,target=/go/pkg/mod \
    --mount=type=cache,target=/root/.cache/go-build \
    for attempt in 1 2 3 4 5; do \
      xcaddy build --with github.com/mholt/caddy-ratelimit && break; \
      if [ "$attempt" = "5" ]; then \
        echo "xcaddy build falhou após 5 tentativas" >&2; exit 1; \
      fi; \
      echo "xcaddy build falhou (tentativa $attempt/5); nova tentativa em 5s..." >&2; \
      sleep 5; \
    done

FROM caddy@sha256:b4e3952384eb9524a887633ce65c752dd7c71314d2c2acf98cd5c715aaa534f0

COPY --from=builder /usr/bin/caddy /usr/bin/caddy

# DOP-05: wrapper que expande *_FILE (Docker secrets) para {$DOMAIN}/{$ACME_EMAIL}
COPY entrypoint.sh /usr/local/bin/caddy-entrypoint.sh
RUN chmod +x /usr/local/bin/caddy-entrypoint.sh

ENTRYPOINT ["/usr/local/bin/caddy-entrypoint.sh"]
CMD ["caddy", "run", "--config", "/etc/caddy/Caddyfile", "--adapter", "caddyfile"]
