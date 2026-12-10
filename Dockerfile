# Digest-pinned for supply-chain integrity; Dependabot keeps tags and digests
# current (.github/dependabot.yml).

# Stage 1: web UI (arch-independent output, built on the native platform).
FROM --platform=$BUILDPLATFORM node:26-alpine@sha256:c6ad9e9c1d80f6eb607c26b4b0a132ff7a2344fad1c78ea3baa2a7d4c8de6d94 AS frontend
WORKDIR /app/web
COPY web/package*.json ./
RUN npm ci
COPY web/ .
# vite writes to ../internal/webui/dist
RUN mkdir -p /app/internal/webui && npm run build

# Stage 2: Go binary, cross-compiled from the native platform. CGO-free
# (pure-Go SQLite), so the result is fully static.
FROM --platform=$BUILDPLATFORM golang:1.26.11-alpine@sha256:ae52b5bc6ed045a9ed26ab03dc19327a802a9cc9aa8b27ed57f5c6b60579b0bb AS builder
WORKDIR /app
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN rm -rf internal/webui/dist
COPY --from=frontend /app/internal/webui/dist ./internal/webui/dist
ARG TARGETOS
ARG TARGETARCH
ARG VERSION=dev
ARG COMMIT=unknown
RUN CGO_ENABLED=0 GOOS=${TARGETOS} GOARCH=${TARGETARCH} go build -trimpath \
    -ldflags="-w -s -X main.version=${VERSION} -X main.commit=${COMMIT}" \
    -o /hoplight ./cmd/hoplight
# Pre-create the data directory owned by the distroless nonroot user so a
# fresh named volume inherits writable ownership.
RUN mkdir -p /out/data && chown 65532:65532 /out/data && chmod 0700 /out/data

# Stage 3: runtime.
FROM gcr.io/distroless/static-debian13:nonroot@sha256:25ac8f0c3b2334a9eb05452266bd4697864a8c8ef0ef71e5e6480d7f92868329
LABEL org.opencontainers.image.title="HopLight" \
      org.opencontainers.image.description="Self-hosted network console for MeshCore LoRa meshes" \
      org.opencontainers.image.licenses="GPL-3.0-or-later" \
      org.opencontainers.image.source="https://github.com/vavallee/hoplight" \
      org.opencontainers.image.url="https://github.com/vavallee/hoplight"
COPY --from=builder /hoplight /hoplight
COPY --from=builder --chown=65532:65532 /out/data /data
COPY LICENSE THIRD_PARTY_LICENSES.md /
USER nonroot
ENV HOPLIGHT_DATA_DIR=/data HOPLIGHT_LISTEN=:8080
VOLUME ["/data"]
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
    CMD ["/hoplight", "healthcheck"]
ENTRYPOINT ["/hoplight"]
CMD ["serve"]
