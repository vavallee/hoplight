// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package webui

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"testing/fstest"
)

func TestDirectoriesAreNotListed(t *testing.T) {
	h := handler(fstest.MapFS{
		"index.html":     {Data: []byte("app")},
		"assets/main.js": {Data: []byte("js")},
	})
	for path, want := range map[string]int{"/assets/": http.StatusNotFound, "/assets": http.StatusNotFound, "/assets/main.js": http.StatusOK, "/nodes": http.StatusOK} {
		w := httptest.NewRecorder()
		h.ServeHTTP(w, httptest.NewRequest(http.MethodGet, path, nil))
		if w.Code != want {
			t.Errorf("%s: %d, want %d", path, w.Code, want)
		}
	}
}
