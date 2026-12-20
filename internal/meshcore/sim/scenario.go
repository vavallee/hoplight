// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package sim

import (
	"math"
	"math/rand/v2"
	"sort"
	"time"

	"github.com/vavallee/hoplight/internal/meshcore/protocol"
)

// Anonymous request kinds the simulated repeaters answer without a login.
const (
	AnonRegions byte = 1
	AnonOwner   byte = 2
	AnonBasic   byte = 3
)

// NodeRef names a scenario node.
type NodeRef struct {
	Name      string
	PublicKey [32]byte
	Lat, Lon  float64
}

// ScenarioInfo lists the nodes added by Options.Scenarios, for tests, the
// history seeder and documentation.
type ScenarioInfo struct {
	// Direct is heard at zero hops by the companion and has six zero-hop
	// neighbours (DirectNeighbours) of varied link quality: strong, fair,
	// one near the SF7 decode limit and one whose two directions differ by
	// more than 8 dB.
	Direct           NodeRef
	DirectNeighbours []NodeRef
	// AntennaMoved are two of DirectNeighbours whose links to Direct step up
	// at AntennaMoveAt, as if Direct's antenna had been moved.
	AntennaMoved  []NodeRef
	AntennaMoveAt time.Time
	// Relays are the repeaters between the companion and Remote, nearest to
	// the companion first. Remote has its own RemoteNeighbours, which are
	// reached only through it. Its clock is wrong (Skewed is the same node).
	Relays           []NodeRef
	Remote           NodeRef
	RemoteNeighbours []NodeRef
	Skewed           NodeRef
	// Silent is a known repeater, last advertised long ago, that never
	// answers anything. Fresh answers but has never been contacted by the
	// operator (no saved password, no history) and is stored without a path.
	Silent NodeRef
	Fresh  NodeRef
}

// scenario is the dynamic part of a scenario world.
type scenario struct {
	moveAt time.Time
	steps  map[[2]int]float64 // dB added to a directed link from moveAt on
	info   ScenarioInfo
	idx    struct {
		direct, remote, silent, fresh int
		relays, dn, rn, moved         []int
	}
}

// mix is the SplitMix64 finaliser.
func mix(x uint64) uint64 {
	x += 0x9e3779b97f4a7c15
	x = (x ^ (x >> 30)) * 0xbf58476d1ce4e5b9
	x = (x ^ (x >> 27)) * 0x94d049bb133111eb
	return x ^ (x >> 31)
}

// h01 maps its inputs to a stable pseudo-random number in [0,1).
func h01(seed uint64, parts ...uint64) float64 {
	h := mix(seed)
	for _, p := range parts {
		h = mix(h ^ p)
	}
	return float64(h>>11) / (1 << 53)
}

// hnorm is a stable pseudo-random number with mean 0 and standard deviation 1.
func hnorm(seed uint64, parts ...uint64) float64 {
	var s float64
	for i := range 4 {
		s += h01(seed, append(parts, uint64(i+1)<<56)...)
	}
	return (s - 2) / math.Sqrt(4.0/12)
}

func quarter(v float64) float64 { return math.Round(v*4) / 4 }

type linkSpec struct {
	a, b   int
	ab, ba float64 // SNR at which b hears a, and a hears b
}

// addScenario appends the workbench scenario nodes. It runs after the
// ordinary world has been built, links and routes included, so adding it does
// not change any ordinary node, key, link or route.
func (w *world) addScenario(rng *rand.Rand, o Options, newID func(bool) identity) {
	mk := func(name string, dx, dy float64) *node {
		lat := o.CenterLat + dy/111.32
		lon := o.CenterLon + dx/(111.32*math.Cos(o.CenterLat*math.Pi/180))
		nd := &node{idx: len(w.nodes), id: newID(true), typ: protocol.AdvTypeRepeater, name: name, shareLoc: true, scen: true,
			lat: math.Round(lat*1e6) / 1e6, lon: math.Round(lon*1e6) / 1e6}
		nd.owner = ownerTexts[rng.IntN(len(ownerTexts))]
		nd.uptime0 = uint32(3600 + rng.IntN(40*86400)) //nolint:gosec
		nd.battMV = 3800 + rng.IntN(300)
		nd.tempC = 5 + rng.Float64()*25
		w.nodes = append(w.nodes, nd)
		return nd
	}
	// Offsets in km (east, north) from the companion. Invented places.
	direct := mk("Maple Bluff RPT", 1.8, 1.2)
	dn := []*node{
		mk("Quarry Gate RPT", 3.4, 2.9),
		mk("Mill Creek RPT", 0.2, 3.3),
		mk("Hawk Point RPT", 4.6, 0.1),
		mk("Stone Bridge RPT", 3.7, -1.6),
		mk("Elm Crossing RPT", -1.9, 2.9),
		mk("Fox Run RPT", 0.9, -1.5),
	}
	l1 := mk("Low Pass RPT", -2.4, -1.1)
	l2 := mk("Tall Pine RPT", -6.2, -3.8)
	remote := mk("Cedar Gap RPT", -9.5, -6.1)
	rn := []*node{
		mk("Dune Top RPT", -12.4, -4.9),
		mk("Salt Flat RPT", -8.7, -9.8),
		mk("Wind Gap RPT", -11.2, -8.4),
	}
	silent := mk("Fern Hollow RPT", -3.9, 2.2)
	fresh := mk("Aspen Flat RPT", -1.5, -4.6)
	silent.silent = true
	remote.skew = -5400 // the clock is an hour and a half behind

	// A step of +6 dB for two neighbours when the antenna moves.
	steps := map[[2]int]float64{}
	moved := []*node{dn[1], dn[2]}
	stepDB := []float64{6.25, 5.25}
	for i, m := range moved {
		steps[[2]int{m.idx, direct.idx}] = stepDB[i]
		steps[[2]int{direct.idx, m.idx}] = stepDB[i]
	}

	// SNR is what the second node hears of the first, so ab is a->b.
	specs := []linkSpec{
		{0, direct.idx, 7.0, 6.5}, // companion hears Direct at +6.5
		{direct.idx, dn[0].idx, 10.75, 11.5},
		{direct.idx, dn[1].idx, 4.0, 3.5}, // moves to +9.75 / +10.0
		{direct.idx, dn[2].idx, 2.0, -1.25},
		{direct.idx, dn[3].idx, -3.25, 8.5},  // asymmetric: 11.75 dB apart
		{direct.idx, dn[4].idx, -7.25, -7.0}, // near the SF7 limit of -7.5
		{direct.idx, dn[5].idx, -0.75, 0.5},
		{0, l1.idx, 4.75, 5.25},
		{l1.idx, l2.idx, 3.0, 2.5},
		{l2.idx, remote.idx, 1.25, 0.75},
		{remote.idx, rn[0].idx, 6.25, 7.0},
		{remote.idx, rn[1].idx, -3.75, -4.5},
		{remote.idx, rn[2].idx, 2.25, 1.0},
		{l1.idx, silent.idx, 1.0, 0.5},
		{l1.idx, fresh.idx, 3.5, 3.25},
	}
	for _, s := range specs {
		w.snr[[2]int{s.a, s.b}] = s.ab
		w.snr[[2]int{s.b, s.a}] = s.ba
		w.nodes[s.a].links = append(w.nodes[s.a].links, s.b)
		w.nodes[s.b].links = append(w.nodes[s.b].links, s.a)
	}
	for _, nd := range w.nodes {
		sort.Ints(nd.links)
	}
	for i := direct.idx; i < len(w.nodes); i++ {
		nd := w.nodes[i]
		nd.path, nd.reachable = w.route(nd.idx)
		nd.hops = len(nd.path)
		nd.direct = w.linked(0, nd.idx)
	}

	// Reboot schedules: the repeaters an operator watches reboot every
	// couple of weeks at most, so 14 days of history always shows one.
	direct.rebootEvery, remote.rebootEvery = 9*86400, 11*86400
	l1.rebootEvery, l2.rebootEvery = 17*86400, 23*86400
	fresh.rebootEvery, silent.rebootEvery = 13*86400, 90*86400
	for _, n := range dn {
		n.rebootEvery = int64(5+rng.IntN(20)) * 86400
	}
	for _, n := range rn {
		n.rebootEvery = int64(7+rng.IntN(20)) * 86400
	}

	ref := func(n *node) NodeRef { return NodeRef{Name: n.name, PublicKey: n.id.pub, Lat: n.lat, Lon: n.lon} }
	refs := func(ns []*node) []NodeRef {
		out := make([]NodeRef, len(ns))
		for i, n := range ns {
			out[i] = ref(n)
		}
		return out
	}
	sc := &scenario{steps: steps}
	sc.info = ScenarioInfo{
		Direct: ref(direct), DirectNeighbours: refs(dn), AntennaMoved: refs(moved),
		Relays: refs([]*node{l1, l2}), Remote: ref(remote), RemoteNeighbours: refs(rn), Skewed: ref(remote),
		Silent: ref(silent), Fresh: ref(fresh),
	}
	sc.idx.direct, sc.idx.remote, sc.idx.silent, sc.idx.fresh = direct.idx, remote.idx, silent.idx, fresh.idx
	sc.idx.relays = []int{l1.idx, l2.idx}
	for _, n := range dn {
		sc.idx.dn = append(sc.idx.dn, n.idx)
	}
	for _, n := range rn {
		sc.idx.rn = append(sc.idx.rn, n.idx)
	}
	for _, n := range moved {
		sc.idx.moved = append(sc.idx.moved, n.idx)
	}
	w.scen = sc
}

// linkAt is the SNR at which `to` hears `from` at time t. Without a scenario
// it is the fixed value; with one, links fade slowly through the day and the
// antenna move adds its step.
func (w *world) linkAt(from, to int, t time.Time) (float64, bool) {
	v, ok := w.snr[[2]int{from, to}]
	if !ok || w.scen == nil {
		return v, ok
	}
	ts := float64(t.Unix())
	ph := 2 * math.Pi * h01(w.seed, uint64(from), uint64(to)) //nolint:gosec
	fade := 0.45*math.Sin(2*math.Pi*ts/86400+ph) + 0.25*math.Sin(2*math.Pi*ts/5400+1.7*ph)
	if step, ok := w.scen.steps[[2]int{from, to}]; ok && !t.Before(w.scen.moveAt) {
		v += step
	}
	return quarter(v + fade), true
}

// --- per-node time model -------------------------------------------------------

// localHour is the solar hour of day at a node's longitude.
func localHour(nd *node, t time.Time) float64 {
	u := t.UTC()
	h := float64(u.Hour()) + float64(u.Minute())/60 + float64(u.Second())/3600
	return math.Mod(h+nd.lon/15+48, 24)
}

// noiseAt is the node's noise floor in dBm: quieter at night, a few dB
// noisier through the afternoon.
func (r *Radio) noiseAt(nd *node, t time.Time) float64 {
	h := localHour(nd, t)
	dn := math.Sin(2 * math.Pi * (h - 9) / 24)
	z := (h - 15.5) / 1.7
	bump := 3.2 * math.Exp(-z*z)
	off := (h01(r.opts.Seed, uint64(nd.idx), 77)-0.5)*5 + 0                                            //nolint:gosec
	return -113 + off + 1.4*dn + bump + 0.7*hnorm(r.opts.Seed, uint64(nd.idx), uint64(t.Unix()/60), 5) //nolint:gosec
}

// busyIntegral is the integral over [a,b] of 1 + amp*sin(2*pi*(hour-14)/24), in
// seconds: the number of "average seconds" of traffic in the interval.
func busyIntegral(nd *node, a, b time.Time, amp float64) float64 {
	w := 2 * math.Pi / 86400
	off := nd.lon / 15 * 3600
	phi := w * 14 * 3600
	c := func(t time.Time) float64 { return math.Cos(w*(float64(t.Unix())+off) - phi) }
	return b.Sub(a).Seconds() - amp/w*(c(b)-c(a))
}

// bootAt is the time of the node's last reboot at or before t.
func (r *Radio) bootAt(nd *node, t time.Time) time.Time {
	p := nd.rebootEvery
	if p <= 0 {
		p = int64(7+int(h01(r.opts.Seed, uint64(nd.idx), 11)*33)) * 86400 //nolint:gosec
	}
	ph := int64(h01(r.opts.Seed, uint64(nd.idx), 12) * float64(p)) //nolint:gosec
	u := t.Unix()
	k := (u - ph) / p
	if u-ph < 0 {
		k--
	}
	for {
		b := ph + k*p + int64((h01(r.opts.Seed, uint64(nd.idx), uint64(k), 13)-0.5)*6*3600) //nolint:gosec
		if b <= u {
			return time.Unix(b, 0)
		}
		k--
	}
}

// heardSNR is the SNR of the last packet a node heard at time t.
func (r *Radio) heardSNR(nd *node, t time.Time) float64 {
	if len(nd.links) == 0 {
		return 5
	}
	l := nd.links[int(h01(r.opts.Seed, uint64(nd.idx), uint64(t.Unix()/30), 14)*float64(len(nd.links)))%len(nd.links)] //nolint:gosec
	if r.w.nodes[l].silent {
		l = nd.links[0]
	}
	s, _ := r.w.linkAt(l, nd.idx, t)
	return s
}

func (r *Radio) trafficRate(nd *node) float64 {
	if sc := r.w.scen; sc != nil {
		switch nd.idx {
		case sc.idx.direct:
			return 0.09
		case sc.idx.remote:
			return 0.045
		}
	}
	return 0.025 + 0.06*h01(r.opts.Seed, uint64(nd.idx), 15) //nolint:gosec
}

// statusAt is the node's status structure at time t. Everything is a pure
// function of the seed and t, so the history seeder and the live replies agree.
func (r *Radio) statusAt(nd *node, t time.Time) protocol.RepeaterStatus {
	boot := r.bootAt(nd, t)
	f := busyIntegral(nd, boot, t, 0.6)
	fe := busyIntegral(nd, boot, t, 0.95)
	rate := r.trafficRate(nd)
	recv := uint32(rate * f)
	recvFlood := recv * 82 / 100
	sentFlood := recvFlood / 2
	sentDirect := (recv - recvFlood) * 7 / 10
	sent := sentFlood + sentDirect
	errs := uint32(rate * 0.06 * fe)
	nf := r.noiseAt(nd, t)
	snr := r.heardSNR(nd, t)
	rssi := int(math.Max(-127, math.Min(-30, math.Round(nf+snr+hnorm(r.opts.Seed, uint64(nd.idx), uint64(t.Unix()/30), 16))))) //nolint:gosec
	h := localHour(nd, t)
	batt := 3900 + float64(nd.idx%5)*30 + 160*math.Sin(2*math.Pi*(h-9)/24) + 6*hnorm(r.opts.Seed, uint64(nd.idx), uint64(t.Unix()/300), 17) //nolint:gosec
	dir := (recv - recvFlood)
	rx := uint32(float64(recv)*0.16 + float64(errs)*0.08)
	txq := 0
	if h01(r.opts.Seed, uint64(nd.idx), uint64(t.Unix()/60), 18) < 0.06 { //nolint:gosec
		txq = 1
	}
	st := protocol.RepeaterStatus{
		BatteryMV: int(math.Max(3300, math.Min(4250, batt))), TxQueueLen: txq, NoiseFloor: int(math.Round(nf)), LastRSSI: rssi,
		PacketsRecv: recv, PacketsSent: sent, TxAirSecs: uint32(float64(sent) * 0.21),
		UptimeSecs: uint32(t.Sub(boot).Seconds()), //nolint:gosec
		SentFlood:  sentFlood, SentDirect: sentDirect, RecvFlood: recvFlood, RecvDirect: dir,
		LastSNR:    snr,
		DirectDups: uint16(min(uint32(0xFFFF), dir*3/100)), FloodDups: uint16(min(uint32(0xFFFF), recvFlood/5)),
	}
	st.RxAirSecs, st.RecvErrors = &rx, &errs
	return st
}

func encodeStatus(st protocol.RepeaterStatus) []byte {
	b := le.AppendUint16(nil, uint16(st.BatteryMV))      //nolint:gosec
	b = le.AppendUint16(b, uint16(st.TxQueueLen))        //nolint:gosec
	b = le.AppendUint16(b, uint16(int16(st.NoiseFloor))) //nolint:gosec
	b = le.AppendUint16(b, uint16(int16(st.LastRSSI)))   //nolint:gosec
	b = le.AppendUint32(b, st.PacketsRecv)
	b = le.AppendUint32(b, st.PacketsSent)
	b = le.AppendUint32(b, st.TxAirSecs)
	b = le.AppendUint32(b, st.UptimeSecs)
	b = le.AppendUint32(b, st.SentFlood)
	b = le.AppendUint32(b, st.SentDirect)
	b = le.AppendUint32(b, st.RecvFlood)
	b = le.AppendUint32(b, st.RecvDirect)
	b = le.AppendUint16(b, st.ErrEvents)
	b = le.AppendUint16(b, uint16(int16(math.Round(st.LastSNR*4)))) //nolint:gosec
	b = le.AppendUint16(b, st.DirectDups)
	b = le.AppendUint16(b, st.FloodDups)
	b = le.AppendUint32(b, *st.RxAirSecs)
	return le.AppendUint32(b, *st.RecvErrors)
}

// neighbourSNR is the SNR in a repeater's neighbour table for link l->nd.
func (r *Radio) neighbourSNR(nd *node, l int, t time.Time) float64 {
	s, _ := r.w.linkAt(l, nd.idx, t)
	return quarter(s + 0.5*hnorm(r.opts.Seed, uint64(nd.idx), uint64(l), uint64(t.Unix()/600), 19)) //nolint:gosec
}

// neighbourAgo is how long ago nd last heard neighbour l, in seconds: often
// for strong links, rarely for weak ones, and for an offline neighbour the age
// of its last advert.
func (r *Radio) neighbourAgo(nd *node, l int, t time.Time) uint32 {
	o := r.w.nodes[l]
	if o.silent {
		age := t.Unix() - int64(o.advertAt)
		return uint32(max(age, 60) + int64(h01(r.opts.Seed, uint64(l), 20)*3600)) //nolint:gosec
	}
	s, _ := r.w.linkAt(l, nd.idx, t)
	mu := 120 + 90*math.Pow(math.Max(0, 7-s), 1.3)
	bucket := t.Unix() / 600
	ago := 5 + h01(r.opts.Seed, uint64(nd.idx), uint64(l), uint64(bucket), 21)*2*mu + float64(t.Unix()%600) //nolint:gosec
	return uint32(math.Min(ago, 6900))
}

// traceOK decides, with u uniform in [0,1), whether a trace survives a hop
// heard at snr: certain above -4 dB, increasingly unlikely down to -9 dB.
func traceOK(snr, u float64) bool {
	p := 1.0
	if snr < -4 {
		p = math.Max(0.15, 1-(-4-snr)/5*0.85)
	}
	return u < p*0.99
}

// --- public views ------------------------------------------------------------

// Scenario returns the scenario nodes, if Options.Scenarios is set.
func (r *Radio) Scenario() (ScenarioInfo, bool) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.w.scen == nil {
		return ScenarioInfo{}, false
	}
	info := r.w.scen.info
	info.AntennaMoveAt = r.w.scen.moveAt
	return info, true
}

// LinkSNR is the current SNR at which `to` hears `from`, for linked nodes.
func (r *Radio) LinkSNR(from, to [32]byte) (float64, bool) {
	r.mu.Lock()
	defer r.mu.Unlock()
	a, b := r.w.byPubAll(from), r.w.byPubAll(to)
	if a == nil || b == nil {
		return 0, false
	}
	return r.w.linkAt(a.idx, b.idx, r.now())
}

// ClockSkew is how far a node's clock is from true time, in seconds.
func (r *Radio) ClockSkew(pub [32]byte) int64 {
	r.mu.Lock()
	defer r.mu.Unlock()
	if n := r.w.byPub(pub); n != nil {
		return n.skew
	}
	return 0
}

func (w *world) byPubAll(pub [32]byte) *node {
	for _, n := range w.nodes {
		if n.id.pub == pub {
			return n
		}
	}
	return nil
}

func (r *Radio) now() time.Time {
	if r.opts.Clock != nil {
		return r.opts.Clock()
	}
	return time.Now()
}

// anonResponse answers an anonymous (no login) request.
func (r *Radio) anonResponse(nd *node, data []byte) ([]byte, bool) {
	if nd == nil || nd.silent || nd.typ == protocol.AdvTypeChat || len(data) == 0 {
		return nil, false
	}
	switch data[0] {
	case AnonRegions:
		return []byte("*"), true
	case AnonOwner:
		return r.nodeResponse(nd, []byte{protocol.ReqGetOwnerInfo})
	case AnonBasic:
		return append(le.AppendUint32(nil, uint32(r.now().Unix()+nd.skew)), 0), true //nolint:gosec
	}
	return nil, false
}

// warmup has every stored contact advertise once shortly after a client
// connects, so contacts carry the SNR, RSSI and hop count a real radio would
// have heard by then.
func (r *Radio) warmup(c *conn) {
	var list []*node
	for _, nd := range r.w.nodes[1:] {
		if nd.reachable && !nd.silent && r.findContact(nd.id.pub[:]) != nil {
			list = append(list, nd)
		}
	}
	d := 25 * r.opts.HopDelay
	for i, nd := range list {
		r.after(c, d+time.Duration(i)*r.opts.HopDelay/2, func() { r.advertFrom(c, nd) })
	}
}

// storeScenarioNode stores a scenario node as a radio contact. Paths are
// known for every node except the never-contacted repeater and one of the
// remote repeater's neighbours, which the radio has only heard by flood.
func (r *Radio) storeScenarioNode(nd *node, now uint32) {
	sc := r.w.scen
	nd.advertAt = now - uint32(120+nd.idx*37%900) //nolint:gosec
	if nd.silent {
		nd.advertAt = now - uint32(19*86400+nd.idx*61) //nolint:gosec
	}
	c := r.contactFromNode(nd)
	c.lastMod = nd.advertAt + 30
	if nd.idx != sc.idx.fresh && nd.idx != sc.idx.rn[2] {
		c.outPathLen = byte(nd.hops) //nolint:gosec
		c.outPath = r.w.pathHashes(nd.path)
	}
	r.contacts = append(r.contacts, c)
}
