// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package api

import (
	"context"
	"encoding/hex"
	"errors"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"

	"github.com/vavallee/hoplight/internal/auth"
	"github.com/vavallee/hoplight/internal/diag"
	"github.com/vavallee/hoplight/internal/hops"
	"github.com/vavallee/hoplight/internal/lora"
	"github.com/vavallee/hoplight/internal/meshcore/client"
	"github.com/vavallee/hoplight/internal/meshcore/packet"
	"github.com/vavallee/hoplight/internal/meshcore/protocol"
	"github.com/vavallee/hoplight/internal/meshcore/transport"
	"github.com/vavallee/hoplight/internal/radio"
	"github.com/vavallee/hoplight/internal/store"
)

// RadioAPI is the radio surface the HTTP layer uses (implemented by
// *radio.Service).
type RadioAPI interface {
	State() radio.State
	TxState(ctx context.Context) radio.TxState
	LastStats() map[string]any
	Reconnect()
	Disconnect()
	ApplyConfig(ctx context.Context, c radio.Config) error
	Advanced(ctx context.Context) (map[string]any, error)
	SendAdvert(ctx context.Context, flood bool) error
	Reboot() error
	SyncClock(ctx context.Context) error
	ExportPrivateKey(ctx context.Context) ([]byte, error)
	ImportPrivateKey(ctx context.Context, prv []byte) error
	CompanionCLI(ctx context.Context, cmd string) (string, error)
	SelfTelemetry(ctx context.Context) ([]protocol.LPPValue, error)

	RemoveContact(ctx context.Context, key string) error
	ResetPath(ctx context.Context, key string) error
	SetPath(ctx context.Context, key string, hops []string) error
	SetFavorite(ctx context.Context, key string, fav bool) error
	ExportContact(ctx context.Context, key string) ([]byte, error)
	ImportContact(ctx context.Context, raw []byte) (*store.Contact, error)
	AddContactManual(ctx context.Context, key, name string, typ int) (*store.Contact, error)

	SendDM(ctx context.Context, key, text string, userID int64) (*store.Message, error)
	SendChannel(ctx context.Context, channelID int64, text string, userID int64) (*store.Message, error)
	Resolver(ctx context.Context) *hops.Resolver
	AnnotatePackets(ctx context.Context, ps []store.Packet)
	AttachPaths(ctx context.Context, ms ...*store.Message)
	AddChannel(ctx context.Context, name, secretHex string) (*store.Channel, error)
	RemoveChannel(ctx context.Context, id int64) error
	ChannelView(c *store.Channel, reveal bool) radio.ChannelView

	Login(ctx context.Context, key, password string, useSaved, save bool) (*radio.LoginResult, error)
	Status(ctx context.Context, key string) (*protocol.RepeaterStatus, error)
	Telemetry(ctx context.Context, key string) ([]protocol.LPPValue, error)
	Neighbours(ctx context.Context, key string) ([]store.Neighbor, error)
	ACL(ctx context.Context, key string) ([]protocol.ACLEntry, error)
	OwnerInfo(ctx context.Context, key string) (*protocol.OwnerInfo, error)
	RemoteCLI(ctx context.Context, key, command string, timeout time.Duration) (string, error)
	Trace(ctx context.Context, hops []string, hashSize int, userID, runID *int64, meta ...radio.TraceMeta) (*radio.TraceResult, error)
	DiscoverPath(ctx context.Context, key string) (*radio.PathResult, error)
	DiscoverNeighbours(ctx context.Context, typeFilter byte, window time.Duration) ([]map[string]any, error)
}

// meshTimeout bounds handlers that wait on over-the-air replies.
const meshTimeout = 90 * time.Second

func (s *Server) mountMesh(r chi.Router) {
	read, send, diag := auth.PermRead, auth.PermMessagesSend, auth.PermDiagnose
	radm, rcfg, secrets := auth.PermRepeaterAdmin, auth.PermRadioConfig, auth.PermSecrets

	r.Get("/radio", auth.Require(read, s.getRadio))
	r.Get("/radio/tx", auth.Require(read, s.getRadioTx))
	r.Patch("/radio/config", auth.Require(rcfg, s.patchRadioConfig))
	r.Get("/radio/advanced", auth.Require(read, s.getRadioAdvanced))
	r.Get("/radio/samples", auth.Require(read, s.getRadioSamples))
	r.Get("/radio/self-telemetry", auth.Require(read, s.getSelfTelemetry))
	r.Post("/radio/advert", auth.Require(diag, s.postAdvert))
	r.Post("/radio/clock-sync", auth.Require(rcfg, s.postClockSync))
	r.Post("/radio/reboot", auth.Require(rcfg, s.postReboot))
	r.Post("/radio/reconnect", auth.Require(rcfg, s.postReconnect))
	r.Post("/radio/disconnect", auth.Require(rcfg, s.postDisconnect))
	r.Post("/radio/cli", auth.Require(rcfg, s.postCompanionCLI))
	r.Post("/radio/private-key/export", auth.Require(secrets, s.postExportKey))
	r.Post("/radio/private-key/import", auth.Require(secrets, s.postImportKey))
	r.Get("/radio/export", auth.Require(read, s.getSelfExport))

	r.Get("/contacts", auth.Require(read, s.listContacts))
	r.Post("/contacts", auth.Require(send, s.addContact))
	r.Route("/contacts/{key}", func(r chi.Router) {
		r.Get("/", auth.Require(read, s.getContact))
		r.Patch("/", auth.Require(send, s.patchContact))
		r.Delete("/", auth.Require(rcfg, s.deleteContact))
		r.Get("/export", auth.Require(read, s.exportContact))
		r.Get("/adverts", auth.Require(read, s.contactAdverts))
		r.Get("/history", auth.Require(read, s.contactHistory))
		r.Get("/neighbours", auth.Require(read, s.storedNeighbours))
		r.Get("/links", auth.Require(read, s.contactLinks))
		r.Get("/reachability", auth.Require(read, s.contactReachability))
		r.Get("/route-history", auth.Require(read, s.contactRouteHistory))
		r.Get("/route-segments", auth.Require(read, s.contactRouteSegments))
		r.Get("/reached-through", auth.Require(read, s.contactReachedThrough))
		r.Post("/reset-path", auth.Require(diag, s.resetPath))
		r.Put("/path", auth.Require(diag, s.setPath))
		r.Post("/discover-path", auth.Require(diag, s.discoverPath))
		r.Post("/status", auth.Require(diag, s.contactStatus))
		r.Post("/telemetry", auth.Require(diag, s.contactTelemetry))
		r.Post("/neighbours", auth.Require(diag, s.fetchNeighbours))
		r.Post("/owner-info", auth.Require(diag, s.ownerInfo))
		r.Post("/login", auth.Require(radm, s.contactLogin))
		r.Delete("/saved-password", auth.Require(radm, s.forgetPassword))
		r.Post("/acl", auth.Require(radm, s.contactACL))
		r.Post("/cli", auth.Require(radm, s.contactCLI))
		s.mountMarkers(r)
	})

	r.Get("/channels", auth.Require(read, s.listChannels))
	r.Post("/channels", auth.Require(rcfg, s.addChannel))
	r.Patch("/channels/{id}", auth.Require(send, s.patchChannel))
	r.Delete("/channels/{id}", auth.Require(rcfg, s.deleteChannel))

	r.Get("/conversations", auth.Require(read, s.listConversations))
	r.Post("/conversations/read", auth.Require(read, s.markRead))
	r.Get("/messages", auth.Require(read, s.listMessages))
	r.Post("/messages/dm", auth.Require(send, s.sendDM))
	r.Post("/messages/channel", auth.Require(send, s.sendChannel))

	r.Get("/packets", auth.Require(read, s.listPackets))
	r.Get("/packets/{id}", auth.Require(read, s.getPacket))
	r.Post("/packets/decode", auth.Require(read, s.decodePacket))

	r.Post("/diag/trace", auth.Require(diag, s.postTrace))
	r.Get("/diag/traces", auth.Require(read, s.listTraces))
	r.Post("/diag/discover", auth.Require(diag, s.postDiscover))

	r.Get("/network/adverts", auth.Require(read, s.networkAdverts))
	r.Get("/network/neighbours", auth.Require(read, s.networkNeighbours))
	r.Get("/network/repeaters", auth.Require(read, s.networkRepeaters))
	r.Get("/network/clocks", auth.Require(read, s.networkClocks))
	r.Get("/network/echoes", auth.Require(read, s.networkEchoes))
	r.Get("/network/coverage", auth.Require(read, s.networkCoverage))
	r.Get("/network/links", auth.Require(read, s.networkLinks))
	r.Get("/network/collisions", auth.Require(read, s.networkCollisions))
	r.Get("/stats/overview", auth.Require(read, s.statsOverview))
}

// radioError maps service errors to HTTP status codes.
func (s *Server) radioError(w http.ResponseWriter, err error) {
	var inv *radio.ErrInvalid
	var de *protocol.DeviceError
	var unexpected *protocol.UnexpectedReplyError
	var short *protocol.ShortFrameError
	switch {
	case errors.As(err, &inv):
		writeError(w, http.StatusBadRequest, inv.Msg)
	case errors.Is(err, radio.ErrNotConnected), errors.Is(err, client.ErrClosed):
		writeError(w, http.StatusServiceUnavailable, "radio is not connected")
	case errors.Is(err, transport.ErrFrameTooLarge):
		writeError(w, http.StatusBadRequest, "too long to send to the radio")
	case errors.Is(err, radio.ErrNoResponse):
		writeJSON(w, http.StatusGatewayTimeout, apiError{Error: err.Error(), Code: "no_response"})
	case errors.Is(err, context.DeadlineExceeded), errors.Is(err, client.ErrTimeout):
		writeJSON(w, http.StatusGatewayTimeout, apiError{Error: "timed out waiting for the radio", Code: "timeout"})
	case errors.Is(err, store.ErrNotFound):
		writeError(w, http.StatusNotFound, "not found")
	case errors.As(err, &de):
		writeJSON(w, http.StatusBadGateway, apiError{Error: de.Error(), Code: "device_error"})
	case errors.As(err, &unexpected), errors.As(err, &short):
		writeJSON(w, http.StatusBadGateway, apiError{Error: err.Error(), Code: "unexpected_reply"})
	case errors.Is(err, context.Canceled):
		// client went away
	default:
		s.log.Error("radio operation failed", "err", err)
		writeError(w, http.StatusInternalServerError, err.Error())
	}
}

func meshCtx(r *http.Request) (context.Context, context.CancelFunc) {
	return context.WithTimeout(r.Context(), meshTimeout)
}

func keyParam(w http.ResponseWriter, r *http.Request) (string, bool) {
	k := strings.ToLower(chi.URLParam(r, "key"))
	if b, err := hex.DecodeString(k); err != nil || len(b) != 32 {
		writeError(w, http.StatusBadRequest, "contact key must be 64 hex characters")
		return "", false
	}
	return k, true
}

func userID(r *http.Request) int64 {
	if p := auth.FromContext(r.Context()); p != nil {
		return p.UserID
	}
	return 0
}

func sinceParam(r *http.Request, def time.Duration) int64 {
	if v := r.URL.Query().Get("since"); v != "" {
		if d, err := time.ParseDuration(v); err == nil && d > 0 {
			return time.Now().Add(-d).UnixMilli()
		}
		if ms, err := strconv.ParseInt(v, 10, 64); err == nil {
			return ms
		}
	}
	return time.Now().Add(-def).UnixMilli()
}

// --- radio ------------------------------------------------------------------

func (s *Server) getRadio(w http.ResponseWriter, _ *http.Request) {
	st := s.radio.State()
	// decode_limit_db is the demodulator SNR limit at the radio's spreading
	// factor, null while the radio is not connected; decode_limits is the
	// whole table.
	var limit *float64
	if st.Self != nil {
		if db, ok := lora.DecodeLimitDB(st.Self.SF); ok {
			limit = &db
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"state": st, "stats": s.radio.LastStats(), "decode_limit_db": limit, "decode_limits": lora.Limits()})
}

func (s *Server) patchRadioConfig(w http.ResponseWriter, r *http.Request) {
	var c radio.Config
	if err := decode(r, &c); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	ctx, cancel := meshCtx(r)
	defer cancel()
	if err := s.radio.ApplyConfig(ctx, c); err != nil {
		s.audit(r, "radio.config", "", c, "error")
		s.radioError(w, err)
		return
	}
	s.audit(r, "radio.config", "", c, "ok")
	writeJSON(w, http.StatusOK, s.radio.State())
}

func (s *Server) getRadioAdvanced(w http.ResponseWriter, r *http.Request) {
	out, err := s.radio.Advanced(r.Context())
	if err != nil {
		s.radioError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *Server) getRadioSamples(w http.ResponseWriter, r *http.Request) {
	out, err := s.store.RadioSamples(r.Context(), sinceParam(r, 24*time.Hour))
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *Server) getSelfTelemetry(w http.ResponseWriter, r *http.Request) {
	v, err := s.radio.SelfTelemetry(r.Context())
	if err != nil {
		s.radioError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, v)
}

func (s *Server) postAdvert(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Flood bool `json:"flood"`
	}
	if r.ContentLength != 0 {
		if err := decode(r, &req); err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
	}
	if err := s.radio.SendAdvert(r.Context(), req.Flood); err != nil {
		s.radioError(w, err)
		return
	}
	s.audit(r, "radio.advert", "", req, "ok")
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) postClockSync(w http.ResponseWriter, r *http.Request) {
	if err := s.radio.SyncClock(r.Context()); err != nil {
		s.radioError(w, err)
		return
	}
	s.audit(r, "radio.clock_sync", "", nil, "ok")
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) postReboot(w http.ResponseWriter, r *http.Request) {
	if err := s.radio.Reboot(); err != nil {
		s.radioError(w, err)
		return
	}
	s.audit(r, "radio.reboot", "", nil, "ok")
	w.WriteHeader(http.StatusAccepted)
}

func (s *Server) postReconnect(w http.ResponseWriter, r *http.Request) {
	s.radio.Reconnect()
	s.audit(r, "radio.reconnect", "", nil, "ok")
	w.WriteHeader(http.StatusAccepted)
}

func (s *Server) postDisconnect(w http.ResponseWriter, r *http.Request) {
	s.radio.Disconnect()
	s.audit(r, "radio.disconnect", "", nil, "ok")
	w.WriteHeader(http.StatusAccepted)
}

func (s *Server) postCompanionCLI(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Command string `json:"command"`
	}
	if err := decode(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if credentialCommand.MatchString(req.Command) && !auth.FromContext(r.Context()).Can(auth.PermSecrets) {
		s.audit(r, "radio.cli", "", map[string]string{"command": redactCommand(req.Command)}, "denied")
		writeError(w, http.StatusForbidden, "this command reads or sets a credential and needs "+string(auth.PermSecrets))
		return
	}
	out, err := s.radio.CompanionCLI(r.Context(), req.Command)
	s.audit(r, "radio.cli", "", map[string]string{"command": redactCommand(req.Command)}, outcome(err))
	if err != nil {
		s.radioError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"reply": out})
}

func outcome(err error) string {
	if err != nil {
		return "error"
	}
	return "ok"
}

func (s *Server) postExportKey(w http.ResponseWriter, r *http.Request) {
	k, err := s.radio.ExportPrivateKey(r.Context())
	s.audit(r, "radio.private_key.export", "", nil, outcome(err))
	if err != nil {
		s.radioError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"private_key": hex.EncodeToString(k)})
}

func (s *Server) postImportKey(w http.ResponseWriter, r *http.Request) {
	var req struct {
		PrivateKey string `json:"private_key"`
	}
	if err := decode(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	b, err := hex.DecodeString(strings.TrimSpace(req.PrivateKey))
	if err != nil {
		writeError(w, http.StatusBadRequest, "private key must be hex")
		return
	}
	err = s.radio.ImportPrivateKey(r.Context(), b)
	s.audit(r, "radio.private_key.import", "", nil, outcome(err))
	if err != nil {
		s.radioError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, s.radio.State())
}

type exportView struct {
	Hex string `json:"hex"`
	URI string `json:"uri"`
}

func (s *Server) getSelfExport(w http.ResponseWriter, r *http.Request) {
	b, err := s.radio.ExportContact(r.Context(), "")
	if err != nil {
		s.radioError(w, err)
		return
	}
	h := hex.EncodeToString(b)
	writeJSON(w, http.StatusOK, exportView{Hex: h, URI: "meshcore://" + h})
}

// --- contacts ---------------------------------------------------------------

const defaultContactLimit = 5000

func (s *Server) listContacts(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	f := store.ContactFilter{Type: queryInt(r, "type", 0), Query: q.Get("q"), Limit: queryInt(r, "limit", 0)}
	if f.Limit <= 0 {
		// Anyone in radio range can add contacts, so the list is bounded.
		f.Limit = defaultContactLimit
	}
	if v := q.Get("on_radio"); v != "" {
		b := v == "1" || v == "true"
		f.OnRadio = &b
	}
	if v := q.Get("seen_within"); v != "" {
		if d, err := time.ParseDuration(v); err == nil {
			f.SinceSecs = int64(d.Seconds())
		}
	}
	cs, err := s.store.ListContacts(r.Context(), f)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, cs)
}

func (s *Server) getContact(w http.ResponseWriter, r *http.Request) {
	k, ok := keyParam(w, r)
	if !ok {
		return
	}
	c, err := s.store.ContactByKey(r.Context(), k)
	if err != nil {
		s.radioError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, c)
}

type addContactReq struct {
	PublicKey string `json:"public_key"`
	Name      string `json:"name"`
	Type      int    `json:"type"`
	// URI accepts meshcore://<advert hex> or
	// meshcore://contact/add?name=&public_key=&type=.
	URI string `json:"uri"`
}

func (s *Server) addContact(w http.ResponseWriter, r *http.Request) {
	var req addContactReq
	if err := decode(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	ctx, cancel := meshCtx(r)
	defer cancel()
	var c *store.Contact
	var err error
	if req.URI != "" {
		c, err = s.importURI(ctx, req.URI)
	} else {
		c, err = s.radio.AddContactManual(ctx, req.PublicKey, req.Name, req.Type)
	}
	if err != nil {
		s.radioError(w, err)
		return
	}
	s.audit(r, "contact.add", c.PublicKey, map[string]string{"name": c.Name}, "ok")
	writeJSON(w, http.StatusCreated, c)
}

func (s *Server) importURI(ctx context.Context, uri string) (*store.Contact, error) {
	const scheme = "meshcore://"
	if !strings.HasPrefix(uri, scheme) {
		return nil, &radio.ErrInvalid{Msg: "URI must start with meshcore://"}
	}
	rest := strings.TrimPrefix(uri, scheme)
	if strings.HasPrefix(rest, "contact/add?") {
		vals, err := parseQuery(strings.TrimPrefix(rest, "contact/add?"))
		if err != nil {
			return nil, &radio.ErrInvalid{Msg: "malformed contact URI"}
		}
		typ, _ := strconv.Atoi(vals.Get("type"))
		if typ == 0 {
			typ = 1
		}
		return s.radio.AddContactManual(ctx, vals.Get("public_key"), vals.Get("name"), typ)
	}
	raw, err := hex.DecodeString(rest)
	if err != nil {
		return nil, &radio.ErrInvalid{Msg: "contact card must be meshcore://<hex advert>"}
	}
	return s.radio.ImportContact(ctx, raw)
}

type patchContactReq struct {
	Favorite *bool   `json:"favorite"`
	Blocked  *bool   `json:"blocked"`
	Notes    *string `json:"notes"`
}

func (s *Server) patchContact(w http.ResponseWriter, r *http.Request) {
	k, ok := keyParam(w, r)
	if !ok {
		return
	}
	var req patchContactReq
	if err := decode(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if req.Notes != nil && len(*req.Notes) > 4000 {
		writeError(w, http.StatusBadRequest, "notes are limited to 4000 bytes")
		return
	}
	if _, err := s.store.ContactByKey(r.Context(), k); err != nil {
		s.radioError(w, err)
		return
	}
	if req.Favorite != nil {
		if err := s.radio.SetFavorite(r.Context(), k, *req.Favorite); err != nil {
			s.radioError(w, err)
			return
		}
	}
	if err := s.store.UpdateContactMeta(r.Context(), k, nil, req.Blocked, req.Notes); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	c, err := s.store.ContactByKey(r.Context(), k)
	if err != nil {
		s.radioError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, c)
}

func (s *Server) deleteContact(w http.ResponseWriter, r *http.Request) {
	k, ok := keyParam(w, r)
	if !ok {
		return
	}
	err := s.radio.RemoveContact(r.Context(), k)
	s.audit(r, "contact.delete", k, nil, outcome(err))
	if err != nil {
		s.radioError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) exportContact(w http.ResponseWriter, r *http.Request) {
	k, ok := keyParam(w, r)
	if !ok {
		return
	}
	b, err := s.radio.ExportContact(r.Context(), k)
	if err != nil {
		s.radioError(w, err)
		return
	}
	h := hex.EncodeToString(b)
	writeJSON(w, http.StatusOK, exportView{Hex: h, URI: "meshcore://" + h})
}

func (s *Server) contactAdverts(w http.ResponseWriter, r *http.Request) {
	k, ok := keyParam(w, r)
	if !ok {
		return
	}
	obs, err := s.store.AdvertObservations(r.Context(), sinceParam(r, 7*24*time.Hour), k, queryInt(r, "limit", 500))
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, obs)
}

func (s *Server) contactHistory(w http.ResponseWriter, r *http.Request) {
	k, ok := keyParam(w, r)
	if !ok {
		return
	}
	kind := r.URL.Query().Get("kind")
	if kind != "lpp" {
		kind = "status"
	}
	pts, err := s.store.TelemetryHistory(r.Context(), k, kind, sinceParam(r, 7*24*time.Hour), queryInt(r, "limit", 1000))
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, pts)
}

func (s *Server) storedNeighbours(w http.ResponseWriter, r *http.Request) {
	k, ok := keyParam(w, r)
	if !ok {
		return
	}
	ns, err := s.store.LatestNeighbors(r.Context(), k)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, ns)
}

// keyOp runs a contact-scoped radio operation and writes its result.
func (s *Server) keyOp(w http.ResponseWriter, r *http.Request, action string, fn func(ctx context.Context, key string) (any, error)) {
	k, ok := keyParam(w, r)
	if !ok {
		return
	}
	ctx, cancel := meshCtx(r)
	defer cancel()
	v, err := fn(ctx, k)
	if action != "" {
		s.audit(r, action, k, nil, outcome(err))
	}
	if err != nil {
		s.radioError(w, err)
		return
	}
	if v == nil {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	writeJSON(w, http.StatusOK, v)
}

func (s *Server) resetPath(w http.ResponseWriter, r *http.Request) {
	s.keyOp(w, r, "contact.reset_path", func(ctx context.Context, k string) (any, error) { return nil, s.radio.ResetPath(ctx, k) })
}

func (s *Server) setPath(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Hops []string `json:"hops"`
	}
	if err := decode(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	s.keyOp(w, r, "contact.set_path", func(ctx context.Context, k string) (any, error) { return nil, s.radio.SetPath(ctx, k, req.Hops) })
}

func (s *Server) discoverPath(w http.ResponseWriter, r *http.Request) {
	s.keyOp(w, r, "", func(ctx context.Context, k string) (any, error) { return s.radio.DiscoverPath(ctx, k) })
}

func (s *Server) contactStatus(w http.ResponseWriter, r *http.Request) {
	s.keyOp(w, r, "", func(ctx context.Context, k string) (any, error) { return s.radio.Status(ctx, k) })
}

func (s *Server) contactTelemetry(w http.ResponseWriter, r *http.Request) {
	s.keyOp(w, r, "", func(ctx context.Context, k string) (any, error) { return s.radio.Telemetry(ctx, k) })
}

func (s *Server) fetchNeighbours(w http.ResponseWriter, r *http.Request) {
	s.keyOp(w, r, "", func(ctx context.Context, k string) (any, error) { return s.radio.Neighbours(ctx, k) })
}

func (s *Server) ownerInfo(w http.ResponseWriter, r *http.Request) {
	s.keyOp(w, r, "", func(ctx context.Context, k string) (any, error) { return s.radio.OwnerInfo(ctx, k) })
}

func (s *Server) contactACL(w http.ResponseWriter, r *http.Request) {
	s.keyOp(w, r, "", func(ctx context.Context, k string) (any, error) { return s.radio.ACL(ctx, k) })
}

type repeaterLoginReq struct {
	Password string `json:"password"`
	UseSaved bool   `json:"use_saved"`
	Save     bool   `json:"save"`
}

func (s *Server) contactLogin(w http.ResponseWriter, r *http.Request) {
	var req repeaterLoginReq
	if err := decode(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	s.keyOp(w, r, "repeater.login", func(ctx context.Context, k string) (any, error) {
		return s.radio.Login(ctx, k, req.Password, req.UseSaved, req.Save)
	})
}

func (s *Server) forgetPassword(w http.ResponseWriter, r *http.Request) {
	s.keyOp(w, r, "repeater.forget_password", func(ctx context.Context, k string) (any, error) {
		return nil, s.store.SetAdminSecret(ctx, k, nil)
	})
}

func (s *Server) contactCLI(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Command string `json:"command"`
	}
	if err := decode(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	k, ok := keyParam(w, r)
	if !ok {
		return
	}
	ctx, cancel := meshCtx(r)
	defer cancel()
	reply, err := s.radio.RemoteCLI(ctx, k, req.Command, 0)
	s.audit(r, "repeater.cli", k, map[string]string{"command": redactCommand(req.Command)}, outcome(err))
	if err != nil {
		s.radioError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"reply": reply})
}

// --- channels ---------------------------------------------------------------

func (s *Server) listChannels(w http.ResponseWriter, r *http.Request) {
	reveal := r.URL.Query().Get("reveal") == "1"
	if p := auth.FromContext(r.Context()); reveal && (p == nil || !p.Can(auth.PermSecrets)) {
		writeError(w, http.StatusForbidden, "revealing channel secrets requires the radio:secrets permission")
		return
	}
	chs, err := s.store.ListChannels(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	out := make([]radio.ChannelView, 0, len(chs))
	for i := range chs {
		out = append(out, s.radio.ChannelView(&chs[i], reveal))
	}
	if reveal {
		s.audit(r, "channel.reveal_secrets", "", nil, "ok")
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *Server) addChannel(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Name   string `json:"name"`
		Secret string `json:"secret"`
	}
	if err := decode(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	ctx, cancel := meshCtx(r)
	defer cancel()
	ch, err := s.radio.AddChannel(ctx, req.Name, req.Secret)
	s.audit(r, "channel.add", req.Name, nil, outcome(err))
	if err != nil {
		s.radioError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, s.radio.ChannelView(ch, false))
}

func (s *Server) patchChannel(w http.ResponseWriter, r *http.Request) {
	id, err := idParam(r, "id")
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid channel id")
		return
	}
	var req struct {
		Muted      *bool   `json:"muted"`
		FloodScope *string `json:"flood_scope"`
	}
	if err := decode(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if req.FloodScope != nil && len(*req.FloodScope) > 31 {
		writeError(w, http.StatusBadRequest, "flood scope is at most 31 bytes")
		return
	}
	if err := s.store.UpdateChannelMeta(r.Context(), id, req.Muted, req.FloodScope); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	ch, err := s.store.ChannelByID(r.Context(), id)
	if err != nil {
		s.radioError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, s.radio.ChannelView(ch, false))
}

func (s *Server) deleteChannel(w http.ResponseWriter, r *http.Request) {
	id, err := idParam(r, "id")
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid channel id")
		return
	}
	err = s.radio.RemoveChannel(r.Context(), id)
	s.audit(r, "channel.delete", strconv.FormatInt(id, 10), nil, outcome(err))
	if err != nil {
		s.radioError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// --- messages ---------------------------------------------------------------

func (s *Server) listConversations(w http.ResponseWriter, r *http.Request) {
	cs, err := s.store.Conversations(r.Context(), userID(r))
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, cs)
}

func (s *Server) markRead(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Conversation string `json:"conversation"` // "dm:<key>" or "ch:<id>"
		LastID       int64  `json:"last_id"`
		All          bool   `json:"all"`
	}
	if err := decode(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	var err error
	switch {
	case req.All:
		err = s.store.MarkAllRead(r.Context(), userID(r))
	case strings.HasPrefix(req.Conversation, "dm:") || strings.HasPrefix(req.Conversation, "ch:"):
		err = s.store.MarkRead(r.Context(), userID(r), req.Conversation, req.LastID)
	default:
		writeError(w, http.StatusBadRequest, "conversation must be dm:<key> or ch:<id>, or set all")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) listMessages(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	f := store.MessageFilter{Kind: q.Get("kind"), Conversation: strings.ToLower(q.Get("conversation")), BeforeID: queryInt64(r, "before", 0),
		AfterID: queryInt64(r, "after", 0), Query: q.Get("q"), Limit: queryInt(r, "limit", 100)}
	if f.Kind != "" && f.Kind != "dm" && f.Kind != "channel" {
		writeError(w, http.StatusBadRequest, "kind must be dm or channel")
		return
	}
	ms, err := s.store.ListMessages(r.Context(), f)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	refs := make([]*store.Message, len(ms))
	for i := range ms {
		refs[i] = &ms[i]
	}
	s.radio.AttachPaths(r.Context(), refs...)
	writeJSON(w, http.StatusOK, ms)
}

func (s *Server) sendDM(w http.ResponseWriter, r *http.Request) {
	var req struct {
		PublicKey string `json:"public_key"`
		Text      string `json:"text"`
	}
	if err := decode(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	m, err := s.radio.SendDM(r.Context(), strings.ToLower(req.PublicKey), req.Text, userID(r))
	if err != nil {
		s.radioError(w, err)
		return
	}
	writeJSON(w, http.StatusAccepted, m)
}

func (s *Server) sendChannel(w http.ResponseWriter, r *http.Request) {
	var req struct {
		ChannelID int64  `json:"channel_id"`
		Text      string `json:"text"`
	}
	if err := decode(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	m, err := s.radio.SendChannel(r.Context(), req.ChannelID, req.Text, userID(r))
	if err != nil {
		s.radioError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, m)
}

// --- packets ----------------------------------------------------------------

func (s *Server) listPackets(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	f := store.PacketFilter{BeforeID: queryInt64(r, "before", 0), Hash: q.Get("hash"), Undecrypted: q.Get("undecrypted") == "1", Limit: queryInt(r, "limit", 200)}
	if q.Get("since") != "" {
		f.SinceMS = sinceParam(r, 0)
	}
	for _, t := range q["type"] {
		for _, p := range strings.Split(t, ",") {
			if n, err := strconv.Atoi(strings.TrimSpace(p)); err == nil {
				f.Types = append(f.Types, n)
			}
		}
	}
	ps, err := s.store.ListPackets(r.Context(), f)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	s.radio.AnnotatePackets(r.Context(), ps)
	writeJSON(w, http.StatusOK, ps)
}

func (s *Server) getPacket(w http.ResponseWriter, r *http.Request) {
	id, err := idParam(r, "id")
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid packet id")
		return
	}
	p, err := s.store.PacketByID(r.Context(), id)
	if err != nil {
		s.radioError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"packet": p, "decoded": s.dissect(r.Context(), p.Raw)})
}

func (s *Server) decodePacket(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Hex string `json:"hex"`
	}
	if err := decode(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	raw, err := hex.DecodeString(strings.Join(strings.Fields(req.Hex), ""))
	if err != nil || len(raw) == 0 || len(raw) > 512 {
		writeError(w, http.StatusBadRequest, "hex must be a non-empty packet of at most 512 bytes")
		return
	}
	writeJSON(w, http.StatusOK, s.dissect(r.Context(), raw))
}

// dissection is a layered breakdown of a raw packet for the inspector.
type dissection struct {
	Error   string         `json:"error,omitempty"`
	Header  *packet.Packet `json:"header,omitempty"`
	Route   string         `json:"route,omitempty"`
	Type    string         `json:"type,omitempty"`
	Path    []string       `json:"path,omitempty"`
	Payload string         `json:"payload,omitempty"`
	Fields  map[string]any `json:"fields,omitempty"`
}

func (s *Server) dissect(ctx context.Context, raw []byte) dissection {
	p, err := packet.Parse(raw)
	if err != nil {
		return dissection{Error: err.Error()}
	}
	d := dissection{Header: p, Route: packet.RouteName(p.Route), Type: packet.TypeName(p.Type), Path: p.PathHex(), Payload: hex.EncodeToString(p.Payload), Fields: map[string]any{}}
	switch p.Type {
	case packet.TypeAdvert:
		if a, err := packet.DecodeAdvert(p.Payload); err == nil {
			d.Fields["advert"] = a
		}
	case packet.TypeGrpTxt, packet.TypeGrpData:
		g, err := packet.SplitGroup(p.Payload)
		if err != nil {
			break
		}
		d.Fields["channel_hash"] = hex.EncodeToString([]byte{g.ChannelHash})
		chs, _ := s.store.ListChannels(ctx)
		for _, ch := range chs {
			if packet.ChannelHash(ch.Secret) != g.ChannelHash {
				continue
			}
			pt, err := packet.MACThenDecrypt(ch.Secret, g.MAC, g.CT)
			if err != nil {
				continue
			}
			d.Fields["channel"] = ch.Name
			if gt, err := packet.ParseGroupText(pt); err == nil && p.Type == packet.TypeGrpTxt {
				d.Fields["message"] = gt
			} else {
				d.Fields["plaintext"] = hex.EncodeToString(pt)
			}
			break
		}
	case packet.TypeTxtMsg, packet.TypeReq, packet.TypeResponse, packet.TypePath:
		if dg, err := packet.SplitDatagram(p.Payload); err == nil {
			d.Fields["dest_hash"] = hex.EncodeToString([]byte{dg.Dest})
			d.Fields["src_hash"] = hex.EncodeToString([]byte{dg.Src})
			d.Fields["mac"] = hex.EncodeToString(dg.MAC)
			d.Fields["ciphertext_len"] = len(dg.CT)
			d.Fields["note"] = "end-to-end encrypted between the two nodes; not decryptable here"
		}
	case packet.TypeAnonReq:
		if a, err := packet.SplitAnonReq(p.Payload); err == nil {
			d.Fields["dest_hash"] = hex.EncodeToString([]byte{a.Dest})
			d.Fields["sender_public_key"] = hex.EncodeToString(a.SenderPub[:])
		}
	case packet.TypeAck:
		if len(p.Payload) >= 4 {
			d.Fields["ack_crc"] = hex.EncodeToString(p.Payload[:4])
		}
	case packet.TypeTrace:
		if t, err := packet.DecodeTrace(p); err == nil {
			d.Fields["trace"] = t
		}
	case packet.TypeControl:
		if c, err := packet.DecodeControl(p.Payload); err == nil {
			d.Fields["control"] = c
		}
	}
	return d
}

// --- diagnostics --------------------------------------------------------------

func (s *Server) postTrace(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Hops     []string `json:"hops"`
		HashSize int      `json:"hash_size"`
		Target   string   `json:"target"` // optional: node measured
		Via      []string `json:"via"`    // optional: relays before it, the first hops
	}
	if err := decode(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if req.HashSize == 0 {
		req.HashSize = 1
	}
	meta, err := diag.MetaFor(req.Target, req.Hops, req.Via)
	if err != nil {
		s.diagError(w, err)
		return
	}
	ctx, cancel := meshCtx(r)
	defer cancel()
	uid := userID(r)
	res, err := s.radio.Trace(ctx, req.Hops, req.HashSize, &uid, nil, meta)
	if err != nil {
		s.radioError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (s *Server) listTraces(w http.ResponseWriter, r *http.Request) {
	ts, err := s.store.ListTraces(r.Context(), queryInt(r, "limit", 100), queryInt64(r, "run_id", 0))
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, ts)
}

func (s *Server) postDiscover(w http.ResponseWriter, r *http.Request) {
	var req struct {
		TypeFilter int `json:"type_filter"` // bitmask of 1<<adv_type; 0 = repeaters
		WindowSecs int `json:"window_secs"`
	}
	if r.ContentLength != 0 {
		if err := decode(r, &req); err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
	}
	if req.TypeFilter <= 0 || req.TypeFilter > 0xFF {
		req.TypeFilter = 1 << protocol.AdvTypeRepeater
	}
	ctx, cancel := meshCtx(r)
	defer cancel()
	res, err := s.radio.DiscoverNeighbours(ctx, byte(req.TypeFilter), time.Duration(req.WindowSecs)*time.Second)
	if err != nil {
		s.radioError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (s *Server) networkAdverts(w http.ResponseWriter, r *http.Request) {
	obs, err := s.store.AdvertObservations(r.Context(), sinceParam(r, 24*time.Hour), r.URL.Query().Get("key"), queryInt(r, "limit", 5000))
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, obs)
}

func (s *Server) networkNeighbours(w http.ResponseWriter, r *http.Request) {
	ns, err := s.store.LatestNeighbors(r.Context(), "")
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, ns)
}

func (s *Server) statsOverview(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	db := s.store.DB
	nowS := time.Now().Unix()
	nowMS := time.Now().UnixMilli()
	out := map[string]any{"radio": s.radio.State(), "db_bytes": s.store.DBSizeBytes(ctx)}

	byType := map[string]map[string]int{}
	rows, err := db.QueryContext(ctx, `SELECT type, COUNT(*), SUM(last_seen >= ?), SUM(last_seen >= ?), SUM(on_radio) FROM contacts GROUP BY type`, nowS-3600, nowS-86400)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	for rows.Next() {
		var t, total, h1, h24, onRadio int
		if err := rows.Scan(&t, &total, &h1, &h24, &onRadio); err == nil {
			byType[typeLabel(t)] = map[string]int{"total": total, "heard_1h": h1, "heard_24h": h24, "on_radio": onRadio}
		}
	}
	rows.Close()
	out["contacts"] = byType

	var msgs24, dm24, ch24 int
	_ = db.QueryRowContext(ctx, `SELECT COUNT(*), COALESCE(SUM(kind='dm'),0), COALESCE(SUM(kind='channel'),0) FROM messages WHERE received_at >= ?`, nowMS-86400000).Scan(&msgs24, &dm24, &ch24)
	out["messages_24h"] = map[string]int{"total": msgs24, "dm": dm24, "channel": ch24}

	pk := map[string]int{}
	rows, err = db.QueryContext(ctx, `SELECT payload_type, COUNT(*) FROM packets WHERE received_at >= ? GROUP BY payload_type`, nowMS-86400000)
	if err == nil {
		for rows.Next() {
			var t, n int
			if rows.Scan(&t, &n) == nil {
				pk[packet.TypeName(t)] = n
			}
		}
		rows.Close()
	}
	out["packets_24h"] = pk

	// Packets per 5-minute bucket over the last 24h, for the activity chart.
	type bucket struct {
		TS    int64    `json:"ts"`
		Count int      `json:"count"`
		Avg   *float64 `json:"avg_snr"`
	}
	buckets := []bucket{}
	rows, err = db.QueryContext(ctx, `SELECT (received_at / 300000) * 300000 AS b, COUNT(*), AVG(snr) FROM packets WHERE received_at >= ? GROUP BY b ORDER BY b`, nowMS-86400000)
	if err == nil {
		for rows.Next() {
			var b bucket
			var avg *float64
			if rows.Scan(&b.TS, &b.Count, &avg) == nil {
				b.Avg = avg
				buckets = append(buckets, b)
			}
		}
		rows.Close()
	}
	out["activity"] = buckets
	writeJSON(w, http.StatusOK, out)
}

func typeLabel(t int) string {
	return map[int]string{1: "chat", 2: "repeater", 3: "room", 4: "sensor"}[t]
}

var secretWord = regexp.MustCompile(`(?i)(password|passwd|\.pwd|secret|prv\.key|\.pin$|^pin$|token|psk)`)

// credentialCommand matches companion commands that read or set a secret. The
// firmware skips leading spaces and a "xx|" prefix, so it is not anchored.
var credentialCommand = regexp.MustCompile(`(?i)wifi\.pwd|prv\.key|set\s+pin(\s|$)`)

// redactCommand drops the arguments of CLI commands that set a credential,
// so the audit log never holds them.
func redactCommand(cmd string) string {
	f := strings.Fields(cmd)
	for i, w := range f {
		if secretWord.MatchString(w) && i+1 < len(f) {
			return strings.Join(f[:i+1], " ") + " ********"
		}
	}
	return cmd
}

func (s *Server) networkRepeaters(w http.ResponseWriter, r *http.Request) {
	ns, err := diag.Repeaters(r.Context(), s.store, s.radio.Resolver(r.Context()), sinceParam(r, 24*time.Hour), time.Now())
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if briefs, err := diag.ReachabilityBriefs(r.Context(), s.store, s.cfg.Radio.RepeaterPoll, time.Now()); err == nil {
		for i := range ns {
			if b, ok := briefs[ns[i].Key]; ok && ns[i].Key != "" {
				ns[i].Reachability = &b
			}
		}
	}
	writeJSON(w, http.StatusOK, ns)
}

func (s *Server) contactReachability(w http.ResponseWriter, r *http.Request) {
	k, ok := keyParam(w, r)
	if !ok {
		return
	}
	out, err := diag.ContactReachability(r.Context(), s.store, s.radio.Resolver(r.Context()), k, s.cfg.Radio.RepeaterPoll, time.Now())
	if err != nil {
		s.radioError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *Server) networkEchoes(w http.ResponseWriter, r *http.Request) {
	es, err := s.store.Echoes(r.Context(), sinceParam(r, 24*time.Hour), 100)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, es)
}

func (s *Server) networkCoverage(w http.ResponseWriter, r *http.Request) {
	self := hops.Self{}
	if st := s.radio.State().Self; st != nil {
		self = hops.Self{Key: st.PublicKeyHex, Lat: st.Lat, Lon: st.Lon}
	}
	c, err := diag.BuildCoverage(r.Context(), s.store, self, sinceParam(r, 7*24*time.Hour), s.cfg.MaxCoverageKM)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, c)
}

func (s *Server) networkLinks(w http.ResponseWriter, r *http.Request) {
	key, name := "", ""
	if st := s.radio.State().Self; st != nil {
		key, name = st.PublicKeyHex, st.Name
	}
	l, err := diag.BuildLinks(r.Context(), s.store, s.radio.Resolver(r.Context()), key, name, sinceParam(r, 7*24*time.Hour))
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, l)
}

func (s *Server) networkCollisions(w http.ResponseWriter, r *http.Request) {
	c, err := diag.BuildCollisions(r.Context(), s.store, sinceParam(r, 7*24*time.Hour), s.cfg.Radio.MaxHopKM)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, c)
}

func (s *Server) networkClocks(w http.ResponseWriter, r *http.Request) {
	cs, err := diag.Clocks(r.Context(), s.store, sinceParam(r, 7*24*time.Hour))
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, cs)
}

// getRadioTx reports the transmit pacing a request made now would meet, so a
// client can show the queue and a countdown before sending one.
func (s *Server) getRadioTx(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, s.radio.TxState(r.Context()))
}
