package api

import (
	_ "embed"
	"net/http"
	"net/url"
)

//go:embed openapi.yaml
var openapiSpec []byte

func (s *Server) openapi(w http.ResponseWriter, _ *http.Request) {
	w.Header().Set("Content-Type", "application/yaml")
	_, _ = w.Write(openapiSpec)
}

func parseQuery(q string) (url.Values, error) { return url.ParseQuery(q) }
