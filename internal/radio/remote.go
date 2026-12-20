// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package radio

import (
	"bytes"
	"context"
	"encoding/hex"
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"

	"github.com/vavallee/hoplight/internal/events"
	"github.com/vavallee/hoplight/internal/meshcore/client"
	"github.com/vavallee/hoplight/internal/meshcore/protocol"
	"github.com/vavallee/hoplight/internal/store"
)

// ErrNoResponse is returned when a remote node does not answer in time. For
// a login this is also what a wrong password looks like: the firmware stays
// silent rather than replying with a failure.
var ErrNoResponse = errors.New("no response from node (out of range, busy, or — for logins — wrong password)")

// noAnonResponse is ErrNoResponse for an anonymous request. A repeater answers
// at most 4 of them every 3 minutes, counting everyone's, and stays silent past
// that, so a timeout most likely means the limit. It matches ErrNoResponse, so
// it maps to the same HTTP status as other remote timeouts.
type noAnonResponse struct{}

func (noAnonResponse) Error() string {
	return "the repeater did not answer. Repeaters answer at most 4 anonymous requests every 3 minutes, counting all users, so wait a few minutes before trying again; otherwise it may be out of range or busy"
}

func (noAnonResponse) Is(target error) bool { return target == ErrNoResponse }

// errNoTrace is the same failure for a trace, which involves no login.
const errNoTrace = "no reply to the trace (a hop is out of range, busy or not forwarding)"

func meshErr(err error) error {
	if errors.Is(err, client.ErrNoReply) {
		return ErrNoResponse
	}
	return err
}

// binaryRequest sends a REQ_TYPE_* request and returns the response body
// (after the 4-byte tag), correlated by tag.
func binaryRequest(ctx context.Context, req func(context.Context, []byte, func(*protocol.Sent, []byte) bool, float64) ([]byte, *protocol.Sent, error), pub [32]byte, data []byte) ([]byte, error) {
	frame, err := protocol.SendBinaryReq(pub, data)
	if err != nil {
		return nil, invalid("%v", err)
	}
	f, _, err := req(ctx, frame, func(sent *protocol.Sent, push []byte) bool {
		if push[0] != protocol.PushBinaryResponse {
			return false
		}
		br, err := protocol.ParseBinaryResponse(push)
		return err == nil && br.Tag == sent.Tag
	}, 1)
	if err != nil {
		return nil, meshErr(err)
	}
	br, err := protocol.ParseBinaryResponse(f)
	if err != nil {
		return nil, err
	}
	return br.Body, nil
}

// LoginResult is the API view of a login attempt.
type LoginResult struct {
	OK          bool   `json:"ok"`
	Admin       bool   `json:"admin"`
	Role        string `json:"role"`
	Permissions int    `json:"permissions"`
	ServerTime  uint32 `json:"server_time"`
	FwLevel     int    `json:"firmware_level"`
}

// Login authenticates to a repeater or room server. An empty password with
// savedPassword=true uses the stored (encrypted) password.
func (s *Service) Login(ctx context.Context, key, password string, useSaved, save bool) (*LoginResult, error) {
	cli, _, pub, err := s.contactForOp(ctx, key)
	if err != nil {
		return nil, err
	}
	if useSaved && password == "" {
		pw, ok, err := s.store.AdminSecret(ctx, key)
		if err != nil {
			return nil, err
		}
		if !ok {
			return nil, invalid("no saved password for this node")
		}
		password = pw
	}
	if len(password) > 15 {
		return nil, invalid("MeshCore passwords are at most 15 bytes")
	}
	if err := s.pace(ctx); err != nil {
		return nil, err
	}
	f, _, err := cli.MeshRequest(ctx, protocol.SendLogin(pub, password), func(_ *protocol.Sent, push []byte) bool {
		if push[0] != protocol.PushLoginSuccess && push[0] != protocol.PushLoginFail {
			return false
		}
		return len(push) >= 8 && bytes.Equal(push[2:8], pub[:6])
	}, 1)
	if err != nil {
		return nil, meshErr(err)
	}
	lr, err := protocol.ParseLogin(f)
	if err != nil {
		return nil, err
	}
	s.heard(ctx, key)
	res := &LoginResult{OK: lr.OK, Admin: lr.IsAdmin, Permissions: int(lr.Permissions), Role: protocol.RoleName(int(lr.Permissions)), ServerTime: lr.ServerTS, FwLevel: lr.FwLevel}
	if !lr.HasACL {
		res.Role = map[bool]string{true: "admin", false: "guest"}[lr.IsAdmin]
	}
	if lr.OK && save {
		if err := s.store.SetAdminSecret(ctx, key, &password); err != nil {
			return nil, err
		}
	}
	return res, nil
}

// Status requests a repeater/room status struct and records it.
func (s *Service) Status(ctx context.Context, key string) (*protocol.RepeaterStatus, error) {
	cli, c, pub, err := s.contactForOp(ctx, key)
	if err != nil {
		return nil, err
	}
	if err := s.pace(ctx); err != nil {
		return nil, err
	}
	body, err := binaryRequest(ctx, cli.MeshRequest, pub, []byte{protocol.ReqGetStatus})
	if err != nil {
		return nil, err
	}
	st, err := protocol.ParseRepeaterStatus(body, c.Type == int(protocol.AdvTypeRoom))
	if err != nil {
		return nil, fmt.Errorf("status response: %w", err)
	}
	s.heard(ctx, key)
	_ = s.store.InsertTelemetry(ctx, key, "status", st)
	s.bus.Publish(events.StatusResult, map[string]any{"public_key": c.PublicKey, "status": st})
	return st, nil
}

// Telemetry requests Cayenne LPP telemetry from a node.
func (s *Service) Telemetry(ctx context.Context, key string) ([]protocol.LPPValue, error) {
	cli, c, pub, err := s.contactForOp(ctx, key)
	if err != nil {
		return nil, err
	}
	if err := s.pace(ctx); err != nil {
		return nil, err
	}
	body, err := binaryRequest(ctx, cli.MeshRequest, pub, protocol.TelemetryReqBody())
	if err != nil {
		return nil, err
	}
	s.heard(ctx, key)
	vals := protocol.ParseLPP(body)
	_ = s.store.InsertTelemetry(ctx, key, "lpp", vals)
	s.bus.Publish(events.TelemetryResult, map[string]any{"public_key": c.PublicKey, "values": vals})
	return vals, nil
}

// SelfTelemetry reads the companion's own sensors.
func (s *Service) SelfTelemetry(ctx context.Context) ([]protocol.LPPValue, error) {
	cli, err := s.client()
	if err != nil {
		return nil, err
	}
	self := s.State().Self
	if self == nil {
		return nil, ErrNotConnected
	}
	f, err := cli.WaitPushAfter(ctx, protocol.SelfTelemetryReq(), func(push []byte) bool {
		return push[0] == protocol.PushTelemetryResponse && len(push) >= 8 && bytes.Equal(push[2:8], self.PublicKey[:6])
	}, 5*time.Second)
	if err != nil {
		return nil, err
	}
	return protocol.ParseLPP(f[8:]), nil
}

// Neighbours fetches a repeater's full neighbour table (paged) and stores
// the snapshot.
func (s *Service) Neighbours(ctx context.Context, key string) ([]store.Neighbor, error) {
	cli, c, pub, err := s.contactForOp(ctx, key)
	if err != nil {
		return nil, err
	}
	if err := s.pace(ctx); err != nil {
		return nil, err
	}
	const prefixLen, pageSize = 6, 12
	var entries []protocol.NeighbourEntry
	err = cli.WithRequestLock(func(req func(context.Context, []byte, func(*protocol.Sent, []byte) bool, float64) ([]byte, *protocol.Sent, error)) error {
		offset := 0
		for page := 0; page < 30; page++ {
			if page > 0 {
				if err := s.tx.wait(Patient(ctx), s.cfg.TxMinGap); err != nil {
					return err
				}
			}
			body, err := binaryRequest(ctx, req, pub, protocol.NeighboursReq(pageSize, uint16(offset), 0, prefixLen, randU32())) //nolint:gosec
			if err != nil {
				if page > 0 && errors.Is(err, ErrNoResponse) {
					return fmt.Errorf("neighbour table incomplete after %d entries: %w", len(entries), err)
				}
				return err
			}
			p, err := protocol.ParseNeighbours(body, prefixLen)
			if err != nil {
				return err
			}
			entries = append(entries, p.Entries...)
			offset += len(p.Entries)
			if len(p.Entries) == 0 || offset >= p.Total {
				return nil
			}
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	s.heard(ctx, key)
	out := make([]store.Neighbor, 0, len(entries))
	for _, e := range entries {
		snr := e.SNR
		ago := int64(e.HeardSecsAgo)
		nk := e.Prefix
		if cs, err := s.store.ContactsByPrefix(ctx, e.Prefix); err == nil && len(cs) == 1 {
			nk = cs[0].PublicKey
		}
		out = append(out, store.Neighbor{RepeaterKey: c.PublicKey, Neighbor: nk, SNR: &snr, HeardSecsAgo: &ago, TS: time.Now().UnixMilli()})
	}
	if err := s.store.ReplaceNeighbors(ctx, c.PublicKey, out); err != nil {
		return nil, err
	}
	s.bus.Publish(events.NeighboursResult, map[string]any{"public_key": c.PublicKey, "neighbours": out})
	return out, nil
}

// ACL fetches a repeater's access list (admin login required).
func (s *Service) ACL(ctx context.Context, key string) ([]protocol.ACLEntry, error) {
	cli, _, pub, err := s.contactForOp(ctx, key)
	if err != nil {
		return nil, err
	}
	if err := s.pace(ctx); err != nil {
		return nil, err
	}
	body, err := binaryRequest(ctx, cli.MeshRequest, pub, protocol.AccessListReq())
	if err != nil {
		return nil, err
	}
	s.heard(ctx, key)
	return protocol.ParseACL(body), nil
}

// OwnerInfo fetches firmware version, name and owner text.
func (s *Service) OwnerInfo(ctx context.Context, key string) (*protocol.OwnerInfo, error) {
	cli, _, pub, err := s.contactForOp(ctx, key)
	if err != nil {
		return nil, err
	}
	if err := s.pace(ctx); err != nil {
		return nil, err
	}
	body, err := binaryRequest(ctx, cli.MeshRequest, pub, []byte{protocol.ReqGetOwnerInfo})
	if err != nil {
		return nil, err
	}
	s.heard(ctx, key)
	return protocol.ParseOwnerInfo(body), nil
}

// --- anonymous requests -----------------------------------------------------

// anonRequest sends an anonymous request (CMD_SEND_ANON_REQ) and returns the
// response body after the tag. No login is involved, but a repeater answers one
// only when it arrives direct, so the radio must already hold a path to it.
// The path is read from the radio, which is what the send uses, not from the
// database. The repeater limits itself to 4 answers per 3 minutes.
func (s *Service) anonRequest(ctx context.Context, key string, kind byte) ([]byte, error) {
	cli, c, pub, err := s.contactForOp(ctx, key)
	if err != nil {
		return nil, err
	}
	if c.Type != int(protocol.AdvTypeRepeater) {
		return nil, invalid("anonymous requests are answered by repeaters; this contact is not one")
	}
	f, err := cli.Do(ctx, protocol.WithKey(protocol.CmdGetContactByKey, pub))
	if err != nil {
		return nil, err
	}
	pc, err := protocol.ParseContact(f)
	if err != nil {
		return nil, err
	}
	data, err := protocol.AnonReqBody(kind, pc.OutPathLen, pc.OutPath)
	if err != nil {
		return nil, invalid("the radio has no known direct path to this repeater, and a repeater only answers anonymous requests sent direct; discover a path first or log in so the radio learns one")
	}
	if err := s.pace(ctx); err != nil {
		return nil, err
	}
	f, _, err = cli.MeshRequest(ctx, protocol.SendAnonReq(pub, data), func(sent *protocol.Sent, push []byte) bool {
		if push[0] != protocol.PushBinaryResponse {
			return false
		}
		br, err := protocol.ParseBinaryResponse(push)
		return err == nil && br.Tag == sent.Tag
	}, 1)
	if errors.Is(err, client.ErrNoReply) {
		return nil, noAnonResponse{}
	}
	if err != nil {
		return nil, err
	}
	br, err := protocol.ParseBinaryResponse(f)
	if err != nil {
		return nil, err
	}
	s.heard(ctx, key)
	return br.Body, nil
}

// AnonOwner asks a repeater for its name, owner text and clock without logging in.
func (s *Service) AnonOwner(ctx context.Context, key string) (*protocol.AnonOwner, error) {
	b, err := s.anonRequest(ctx, key, protocol.AnonReqOwner)
	if err != nil {
		return nil, err
	}
	return protocol.ParseAnonOwner(b)
}

// AnonRegions asks a repeater which regions it floods for, without logging in.
func (s *Service) AnonRegions(ctx context.Context, key string) (*protocol.AnonRegions, error) {
	b, err := s.anonRequest(ctx, key, protocol.AnonReqRegions)
	if err != nil {
		return nil, err
	}
	return protocol.ParseAnonRegions(b)
}

// AnonBasic asks a repeater for its clock and feature flags, without logging in.
func (s *Service) AnonBasic(ctx context.Context, key string) (*protocol.AnonBasic, error) {
	b, err := s.anonRequest(ctx, key, protocol.AnonReqBasic)
	if err != nil {
		return nil, err
	}
	return protocol.ParseAnonBasic(b)
}

// --- remote CLI -------------------------------------------------------------

type cliWaiters struct {
	mu sync.Mutex
	m  map[string]chan string // key "<pubkey>|<tag>"
}

// deliverCLI hands a CLI reply to a waiting RemoteCLI call. Replies carry
// the "xx|" correlation prefix the request used.
func (s *Service) deliverCLI(key, text string) bool {
	if len(text) < 3 || text[2] != '|' {
		return false
	}
	id := strings.ToLower(key) + "|" + text[:2]
	s.cliw.mu.Lock()
	ch, ok := s.cliw.m[id]
	if ok {
		delete(s.cliw.m, id)
	}
	s.cliw.mu.Unlock()
	if ok {
		ch <- text[3:]
	}
	return ok
}

func cliTag(n uint32) string {
	const alphabet = "abcdefghijkmnpqrstuvwxyz23456789"
	return string([]byte{alphabet[(n/32)%32], alphabet[n%32]})
}

// RemoteCLI runs a CLI command on a repeater/room server the session is
// logged in to as admin. CLI text messages are not ACKed; the reply is a
// CLI-typed text message correlated by a two-character prefix.
func (s *Service) RemoteCLI(ctx context.Context, key, command string, timeout time.Duration) (string, error) {
	command = strings.TrimSpace(command)
	if command == "" {
		return "", invalid("command is empty")
	}
	if command == "clock sync" && !s.clockSynced() {
		return "", invalid("%s", errClockUnsynced)
	}
	cli, c, pub, err := s.contactForOp(ctx, key)
	if err != nil {
		return "", err
	}
	if err := s.pace(ctx); err != nil {
		return "", err
	}
	// Firmware reflects exactly two characters before the '|'. Counting rather
	// than drawing at random keeps a late reply from matching a newer command.
	tag := cliTag(s.cliSeq.Add(1))
	id := c.PublicKey + "|" + tag
	ch := make(chan string, 1)
	s.cliw.mu.Lock()
	if s.cliw.m == nil {
		s.cliw.m = map[string]chan string{}
	}
	s.cliw.m[id] = ch
	s.cliw.mu.Unlock()
	defer func() {
		s.cliw.mu.Lock()
		delete(s.cliw.m, id)
		s.cliw.mu.Unlock()
	}()
	frame, err := protocol.SendTxtMsg(protocol.TxtCLIData, 0, uint32(time.Now().Unix()), pub[:6], tag+"|"+command) //nolint:gosec
	if err != nil {
		return "", invalid("%v", err)
	}
	f, err := cli.Do(ctx, frame)
	if err != nil {
		return "", err
	}
	if timeout <= 0 {
		timeout = 20 * time.Second
		if sent, err := protocol.ParseSent(f); err == nil {
			if t := time.Duration(sent.TimeoutMS)*time.Millisecond*2 + 3*time.Second; t > timeout {
				timeout = t
			}
		}
	}
	t := time.NewTimer(timeout)
	defer t.Stop()
	select {
	case reply := <-ch:
		s.heard(ctx, c.PublicKey)
		s.bus.PublishPerm(events.RepeaterCLIReply, "repeater:admin", map[string]any{"public_key": c.PublicKey, "command": command, "reply": reply})
		return reply, nil
	case <-t.C:
		return "", ErrNoResponse
	case <-ctx.Done():
		return "", ctx.Err()
	}
}

// --- trace and path discovery -------------------------------------------------

// TraceResult is the API view of a trace.
type TraceResult struct {
	ID         int64     `json:"id"`
	OK         bool      `json:"ok"`
	Path       []string  `json:"path"`
	HashSize   int       `json:"hash_size"`
	SNRs       []float64 `json:"snrs"`
	DurationMS int64     `json:"duration_ms"`
	Error      string    `json:"error,omitempty"`
	// Resolved names the node each hop most likely is.
	Resolved []store.PathHop `json:"resolved,omitempty"`
}

// Trace sends a TRACE packet along hops (hex prefixes of hashSize bytes;
// hashSize 1, 2, 4 or 8) and records the per-hop SNR.
func (s *Service) Trace(ctx context.Context, hops []string, hashSize int, userID, runID *int64) (*TraceResult, error) {
	cli, err := s.client()
	if err != nil {
		return nil, err
	}
	switch hashSize {
	case 1, 2, 4, 8:
	default:
		return nil, invalid("hash size must be 1, 2, 4 or 8")
	}
	if len(hops) == 0 || len(hops)*hashSize > 64 {
		return nil, invalid("trace needs 1..%d hops at hash size %d", 64/hashSize, hashSize)
	}
	var raw []byte
	norm := make([]string, len(hops))
	for i, h := range hops {
		b, err := hex.DecodeString(strings.TrimSpace(h))
		if err != nil || len(b) < hashSize {
			return nil, invalid("hop %d (%q) must be at least %d hex bytes", i+1, h, hashSize)
		}
		raw = append(raw, b[:hashSize]...)
		norm[i] = hex.EncodeToString(b[:hashSize])
	}
	if err := s.pace(ctx); err != nil {
		return nil, err
	}
	start := time.Now()
	td, _, err := cli.Trace(ctx, randU32(), 0, hashSize, raw)
	res := &TraceResult{Path: norm, HashSize: hashSize, DurationMS: time.Since(start).Milliseconds()}
	if err != nil {
		res.Error = err.Error()
		if errors.Is(err, client.ErrNoReply) {
			res.Error = errNoTrace
		}
	} else {
		res.OK = true
		res.SNRs = td.SNRs
		s.heardRelays(ctx, norm)
	}
	dur := res.DurationMS
	rec := &store.TraceRecord{UserID: userID, RunID: runID, HashSize: hashSize, Path: norm, OK: res.OK, SNRs: res.SNRs, DurationMS: &dur, Error: res.Error}
	if id, err := s.store.InsertTrace(ctx, rec); err == nil {
		res.ID = id
	}
	res.Resolved = s.Resolver(ctx).Path(norm, "")
	s.bus.Publish(events.TraceResult, res)
	if err != nil && !errors.Is(err, client.ErrNoReply) {
		return res, err
	}
	return res, nil
}

// PathResult is the API view of a path discovery.
type PathResult struct {
	PublicKey string   `json:"public_key"`
	OutPath   []string `json:"out_path"` // our route to them
	InPath    []string `json:"in_path"`  // their route back to us
	HashSize  int      `json:"hash_size"`
}

func splitHops(pathLen byte, path []byte) ([]string, int) {
	hops, size := protocol.PathHops(pathLen), protocol.PathHashSize(pathLen)
	out := []string{}
	for i := 0; i < hops && (i+1)*size <= len(path); i++ {
		out = append(out, hex.EncodeToString(path[i*size:(i+1)*size]))
	}
	return out, size
}

// DiscoverPath floods a path-discovery request and returns both directions.
// The firmware does not keep the discovered route, so the out path is
// written back to the radio's contact record (and so to the store).
func (s *Service) DiscoverPath(ctx context.Context, key string) (*PathResult, error) {
	cli, c, pub, err := s.contactForOp(ctx, key)
	if err != nil {
		return nil, err
	}
	if err := s.pace(ctx); err != nil {
		return nil, err
	}
	f, _, err := cli.MeshRequest(ctx, protocol.SendPathDiscovery(pub), func(_ *protocol.Sent, push []byte) bool {
		return push[0] == protocol.PushPathDiscoveryResponse && len(push) >= 8 && bytes.Equal(push[2:8], pub[:6])
	}, 2)
	if err != nil {
		return nil, meshErr(err)
	}
	pd, err := protocol.ParsePathDiscovery(f)
	if err != nil {
		return nil, err
	}
	s.heard(ctx, c.PublicKey)
	res := &PathResult{PublicKey: c.PublicKey}
	res.OutPath, res.HashSize = splitHops(pd.OutPathLen, pd.OutPath)
	res.InPath, _ = splitHops(pd.InPathLen, pd.InPath)
	if pd.OutPathLen != protocol.OutPathUnknown && protocol.PathHops(pd.OutPathLen) >= 0 {
		pc := &protocol.Contact{PublicKey: pub, Type: byte(c.Type), Flags: byte(c.Flags), OutPathLen: pd.OutPathLen, OutPath: pd.OutPath, Name: c.Name, //nolint:gosec
			LastAdvert: uint32(c.LastAdvert), LastMod: uint32(time.Now().Unix())} //nolint:gosec
		if c.Lat != nil {
			pc.Lat, pc.Lon = *c.Lat, *c.Lon
		}
		if _, err := cli.Do(ctx, protocol.EncodeContact(pc)); err != nil {
			s.log.Warn("store discovered path on radio", "err", err)
		}
	}
	s.refreshContact(ctx, cli, pub)
	s.bus.Publish(events.PathDiscovered, res)
	return res, nil
}

// DiscoverNeighbours broadcasts a zero-hop NODE_DISCOVER request and
// collects responses for the given window. Each response carries the SNR at
// which the responder heard us; the push carries the SNR at which we heard
// them, giving both link directions.
func (s *Service) DiscoverNeighbours(ctx context.Context, typeFilter byte, window time.Duration) ([]map[string]any, error) {
	cli, err := s.client()
	if err != nil {
		return nil, err
	}
	if err := s.pace(ctx); err != nil {
		return nil, err
	}
	if window <= 0 || window > 30*time.Second {
		window = 8 * time.Second
	}
	tag := randU32()
	results := []map[string]any{}
	var mu sync.Mutex
	seen := map[string]bool{}
	wctx, cancel := context.WithTimeout(ctx, window)
	defer cancel()
	sub := s.bus.Subscribe(64, func(e events.Event) bool { return e.Type == events.DiscoverResponse })
	defer sub.Close()
	if _, err := cli.Do(ctx, protocol.SendControlData(protocol.NodeDiscoverReq(tag, typeFilter, false, 0))); err != nil {
		return nil, err
	}
	for {
		select {
		case <-wctx.Done():
			mu.Lock()
			defer mu.Unlock()
			return results, nil
		case e, ok := <-sub.C:
			if !ok {
				return results, nil
			}
			d, ok := e.Data.(map[string]any)
			if !ok {
				continue
			}
			node, ok := d["node"].(*protocol.DiscoverResp)
			if !ok || node.Tag != tag || seen[node.Key] {
				continue
			}
			seen[node.Key] = true
			entry := map[string]any{"key": node.Key, "type": protocol.AdvTypeName(node.NodeType), "snr_them": node.SNR, "snr_us": d["rx_snr"], "rssi_us": d["rx_rssi"]}
			if cs, err := s.store.ContactsByPrefix(ctx, node.Key[:min(len(node.Key), 16)]); err == nil && len(cs) == 1 {
				entry["name"], entry["public_key"] = cs[0].Name, cs[0].PublicKey
				s.heard(ctx, cs[0].PublicKey)
			}
			mu.Lock()
			results = append(results, entry)
			mu.Unlock()
		}
	}
}
