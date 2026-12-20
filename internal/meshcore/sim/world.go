// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package sim

import (
	"crypto/sha512"
	"fmt"
	"math"
	"math/rand/v2"
	"sort"
	"time"

	"filippo.io/edwards25519"

	"github.com/vavallee/hoplight/internal/meshcore/packet"
	"github.com/vavallee/hoplight/internal/meshcore/protocol"
)

// identity is a MeshCore node identity derived from a 32-byte Ed25519 seed.
type identity struct {
	prv packet.PrivateKey // firmware "expanded" form: clamped scalar ‖ nonce prefix
	pub [32]byte
}

func identityFromSeed(seed []byte) identity {
	prv := packet.ExpandSeed(seed)
	pub, err := prv.PublicKey()
	if err != nil {
		panic(err) // cannot fail for a clamped scalar
	}
	return identity{prv: prv, pub: pub}
}

func identityFromExpanded(k packet.PrivateKey) (identity, error) {
	pub, err := k.PublicKey()
	if err != nil {
		return identity{}, err
	}
	return identity{prv: k, pub: pub}, nil
}

// sign produces a standard Ed25519 signature from the expanded key, exactly as
// the firmware's ed25519_sign does. For keys made by ExpandSeed it is
// byte-identical to crypto/ed25519.Sign with the seed.
func (id identity) sign(msg []byte) []byte {
	s, err := edwards25519.NewScalar().SetBytesWithClamping(id.prv[:32])
	if err != nil {
		panic(err)
	}
	h := sha512.New()
	h.Write(id.prv[32:])
	h.Write(msg)
	r, _ := edwards25519.NewScalar().SetUniformBytes(h.Sum(nil))
	R := new(edwards25519.Point).ScalarBaseMult(r).Bytes()
	h.Reset()
	h.Write(R)
	h.Write(id.pub[:])
	h.Write(msg)
	k, _ := edwards25519.NewScalar().SetUniformBytes(h.Sum(nil))
	S := edwards25519.NewScalar().MultiplyAdd(k, s, r)
	return append(R, S.Bytes()...)
}

// node is one simulated mesh node. Index 0 of world.nodes is the companion.
type node struct {
	idx      int
	id       identity
	typ      byte
	name     string
	lat, lon float64
	shareLoc bool
	// links lists graph neighbours (sorted by index for determinism).
	links []int
	// direct is true when the node is within zero-hop range of the companion.
	direct bool
	// path is the list of node indexes the companion's packets traverse to
	// reach this node (intermediate repeaters only).
	path      []int
	hops      int
	reachable bool
	// Scenario nodes (Options.Scenarios): silent nodes are offline and never
	// answer or forward; skew is the node clock's error in seconds; rebootEvery
	// is the reboot period in seconds.
	scen        bool
	silent      bool
	skew        int64
	rebootEvery int64
	owner       string
	uptime0     uint32 // uptime at sim start
	battMV      int
	tempC       float64
	advertAt    uint32        // last advert timestamp
	cfg         *nodeSettings // remote CLI settings, created on first use
}

type world struct {
	nodes []*node
	// snr[a][b] is the SNR in dB at which b hears a (only for linked pairs).
	snr map[[2]int]float64
	// Set only with Options.Scenarios: seed and clock for time-varying links.
	seed  uint64
	nowFn func() time.Time
	scen  *scenario
}

func (w *world) linkSNR(from, to int) (float64, bool) {
	if w.scen == nil {
		v, ok := w.snr[[2]int{from, to}]
		return v, ok
	}
	return w.linkAt(from, to, w.nowFn())
}

func (w *world) linked(a, b int) bool {
	_, ok := w.snr[[2]int{a, b}]
	return ok
}

func (w *world) byPub(pub [32]byte) *node {
	for _, n := range w.nodes[1:] {
		if n.id.pub == pub {
			return n
		}
	}
	return nil
}

var (
	repeaterPlaces = []string{"Ridge", "Hilltop", "Harbour", "Water Tower", "North Ridge", "Old Mill", "Pine Hill", "Lakeside",
		"Summit", "Clocktower", "Quarry", "Bluff", "Lighthouse", "Silo", "Overlook", "Ferry Point", "Mount Pleasant", "Grain Elevator",
		"Radio Hill", "Belvedere"}
	chatNames = []string{"Alice 🌲", "Bob T-Deck", "Marie", "Jean-Luc", "Quentin", "Sam's Heltec", "Nomad", "Priya", "Gus 🚲", "Hélène",
		"Tomasz", "Rosalind", "Ines", "Moe", "Kenji", "Zoë", "Rafael", "Old Fox", "Ngozi", "Pat (mobile)", "Lina", "Otto", "Mei", "Dario"}
	roomNames   = []string{"Neighbourhood BBS", "Coffee Room", "Mesh Lounge", "Emergency Net", "Trail Reports"}
	sensorNames = []string{"Weather Stn", "Garden Sensor", "River Gauge", "Snow Depth", "Air Quality"}
	ownerTexts  = []string{"Maintained by the local mesh group", "Contact: mesh@example.org", "Solar powered, 6 W panel",
		"Installed 2026, report outages on #test", "Owner: Rosalind"}
)

// buildWorld generates nodes and topology deterministically from rng.
func buildWorld(rng *rand.Rand, o Options, selfName string) *world {
	w := &world{snr: map[[2]int]float64{}}
	n := o.Nodes

	// Type mix: ~40% repeaters, ~10% rooms, ~5% sensors, rest chat.
	nRep := int(math.Round(float64(n) * 0.40))
	nRoom := int(math.Round(float64(n) * 0.10))
	nSensor := int(math.Round(float64(n) * 0.05))
	if n >= 3 && nRep == 0 {
		nRep = 1
	}
	if n >= 5 && nRoom == 0 {
		nRoom = 1
	}
	if n >= 10 && nSensor == 0 {
		nSensor = 1
	}
	if nRep+nRoom+nSensor > n {
		nSensor, nRoom = 0, 0
		nRep = min(nRep, n)
	}
	types := make([]byte, 0, n)
	for range nRep {
		types = append(types, protocol.AdvTypeRepeater)
	}
	for range nRoom {
		types = append(types, protocol.AdvTypeRoom)
	}
	for range nSensor {
		types = append(types, protocol.AdvTypeSensor)
	}
	for len(types) < n {
		types = append(types, protocol.AdvTypeChat)
	}
	rng.Shuffle(len(types), func(i, j int) { types[i], types[j] = types[j], types[i] })

	usedHash := map[byte]bool{}
	newID := func(uniqueHash bool) identity {
		for {
			var seed [32]byte
			for i := 0; i < 32; i += 8 {
				v := rng.Uint64()
				for k := range 8 {
					seed[i+k] = byte(v >> (8 * k))
				}
			}
			id := identityFromSeed(seed[:])
			if uniqueHash && usedHash[id.pub[0]] {
				continue
			}
			if uniqueHash {
				usedHash[id.pub[0]] = true
			}
			return id
		}
	}

	self := &node{idx: 0, id: newID(true), typ: protocol.AdvTypeChat, name: selfName, lat: o.CenterLat, lon: o.CenterLon, shareLoc: true}
	w.nodes = append(w.nodes, self)

	pick := func(list []string, used map[string]int) string {
		base := list[rng.IntN(len(list))]
		used[base]++
		if used[base] > 1 {
			return fmt.Sprintf("%s %d", base, used[base])
		}
		return base
	}
	usedNames := map[string]int{}
	for i, t := range types {
		// Forwarding nodes need distinct 1-byte hashes so traces and paths
		// resolve unambiguously.
		id := newID(t == protocol.AdvTypeRepeater)
		nd := &node{idx: i + 1, id: id, typ: t}
		maxR := 20.0
		if t == protocol.AdvTypeChat {
			maxR = 15
		}
		r := maxR * math.Sqrt(rng.Float64())
		if t != protocol.AdvTypeRepeater && r < 0.3 {
			r = 0.3
		}
		theta := rng.Float64() * 2 * math.Pi
		nd.lat = o.CenterLat + (r*math.Sin(theta))/111.32
		nd.lon = o.CenterLon + (r*math.Cos(theta))/(111.32*math.Cos(o.CenterLat*math.Pi/180))
		nd.lat = math.Round(nd.lat*1e6) / 1e6
		nd.lon = math.Round(nd.lon*1e6) / 1e6
		switch t {
		case protocol.AdvTypeRepeater:
			nd.name = pick(repeaterPlaces, usedNames) + " RPT"
			nd.shareLoc = true
		case protocol.AdvTypeRoom:
			nd.name = pick(roomNames, usedNames)
			nd.shareLoc = true
		case protocol.AdvTypeSensor:
			nd.name = pick(sensorNames, usedNames)
			nd.shareLoc = true
		default:
			nd.name = pick(chatNames, usedNames)
			nd.shareLoc = rng.Float64() < 0.6
		}
		nd.owner = ownerTexts[rng.IntN(len(ownerTexts))]
		nd.uptime0 = uint32(3600 + rng.IntN(40*86400)) //nolint:gosec // bounded
		nd.battMV = 3700 + rng.IntN(500)
		nd.tempC = 5 + rng.Float64()*25
		w.nodes = append(w.nodes, nd)
	}

	w.buildLinks(rng)
	for _, nd := range w.nodes[1:] {
		nd.path, nd.reachable = w.route(nd.idx)
		nd.hops = len(nd.path)
		nd.direct = w.linked(0, nd.idx)
	}
	if o.Scenarios {
		w.seed = o.Seed
		w.addScenario(rng, o, newID)
	}
	return w
}

func distKM(a, b *node) float64 {
	dy := (a.lat - b.lat) * 111.32
	dx := (a.lon - b.lon) * 111.32 * math.Cos((a.lat+b.lat)/2*math.Pi/180)
	return math.Hypot(dx, dy)
}

func (w *world) addLink(rng *rand.Rand, a, b int) {
	if a == b || w.linked(a, b) {
		return
	}
	d := distKM(w.nodes[a], w.nodes[b])
	base := 11 - 2.0*d + rng.NormFloat64()*1.5
	base = math.Max(-17, math.Min(12.5, base))
	q := func(v float64) float64 { return math.Round(v*4) / 4 } // firmware quantises SNR to 0.25 dB
	w.snr[[2]int{a, b}] = q(base + rng.Float64() - 0.5)
	w.snr[[2]int{b, a}] = q(base + rng.Float64() - 0.5)
	w.nodes[a].links = append(w.nodes[a].links, b)
	w.nodes[b].links = append(w.nodes[b].links, a)
}

func (w *world) buildLinks(rng *rand.Rand) {
	const repRange, selfRange, attachRange, directRange = 10.0, 7.0, 7.0, 2.5
	var reps, others []int
	for _, nd := range w.nodes[1:] {
		if nd.typ == protocol.AdvTypeRepeater {
			reps = append(reps, nd.idx)
		} else {
			others = append(others, nd.idx)
		}
	}
	// Repeater mesh by range.
	for i, a := range reps {
		for _, b := range reps[i+1:] {
			if distKM(w.nodes[a], w.nodes[b]) <= repRange {
				w.addLink(rng, a, b)
			}
		}
	}
	// Join components (closest pair first) so the repeater graph is connected.
	if len(reps) > 1 {
		parent := map[int]int{}
		var find func(int) int
		find = func(x int) int {
			if parent[x] == x {
				return x
			}
			parent[x] = find(parent[x])
			return parent[x]
		}
		for _, r := range reps {
			parent[r] = r
		}
		for _, r := range reps {
			for _, l := range w.nodes[r].links {
				parent[find(r)] = find(l)
			}
		}
		for {
			best, ba, bb := math.Inf(1), -1, -1
			for i, a := range reps {
				for _, b := range reps[i+1:] {
					if find(a) == find(b) {
						continue
					}
					if d := distKM(w.nodes[a], w.nodes[b]); d < best {
						best, ba, bb = d, a, b
					}
				}
			}
			if ba < 0 {
				break
			}
			w.addLink(rng, ba, bb)
			parent[find(ba)] = find(bb)
		}
	}
	nearest := func(from int) int {
		best, bi := math.Inf(1), -1
		for _, r := range reps {
			if d := distKM(w.nodes[from], w.nodes[r]); d < best {
				best, bi = d, r
			}
		}
		return bi
	}
	// Companion to repeaters.
	for _, r := range reps {
		if distKM(w.nodes[0], w.nodes[r]) <= selfRange {
			w.addLink(rng, 0, r)
		}
	}
	if len(w.nodes[0].links) == 0 && len(reps) > 0 {
		w.addLink(rng, 0, nearest(0))
	}
	// End nodes attach to nearby repeaters (and to the companion when close).
	for _, o := range others {
		for _, r := range reps {
			if distKM(w.nodes[o], w.nodes[r]) <= attachRange {
				w.addLink(rng, o, r)
			}
		}
		if len(w.nodes[o].links) == 0 && len(reps) > 0 {
			w.addLink(rng, o, nearest(o))
		}
		if distKM(w.nodes[0], w.nodes[o]) <= directRange || len(reps) == 0 {
			w.addLink(rng, 0, o)
		}
	}
	for _, nd := range w.nodes {
		sort.Ints(nd.links)
	}
}

// route returns the intermediate forwarding nodes on the shortest path from
// the companion to dst (BFS over repeaters; ties broken by node index).
func (w *world) route(dst int) ([]int, bool) {
	prev := map[int]int{0: -1}
	q := []int{0}
	for len(q) > 0 {
		cur := q[0]
		q = q[1:]
		if cur == dst {
			break
		}
		if cur != 0 && w.nodes[cur].typ != protocol.AdvTypeRepeater {
			continue // end nodes do not forward
		}
		for _, nb := range w.nodes[cur].links {
			if _, seen := prev[nb]; !seen {
				prev[nb] = cur
				q = append(q, nb)
			}
		}
	}
	if _, ok := prev[dst]; !ok {
		return nil, false
	}
	var path []int
	for p := prev[dst]; p > 0; p = prev[p] {
		path = append([]int{p}, path...)
	}
	return path, true
}

// pathHashes returns 1-byte hop hashes for a list of node indexes.
func (w *world) pathHashes(idx []int) []byte {
	out := make([]byte, len(idx))
	for i, n := range idx {
		out[i] = w.nodes[n].id.pub[0]
	}
	return out
}

func reversed(in []int) []int {
	out := make([]int, len(in))
	for i, v := range in {
		out[len(in)-1-i] = v
	}
	return out
}

// rxSNR returns the SNR at which the companion hears a packet from n that
// travelled along the companion→n path in reverse.
func (w *world) rxSNR(n *node) float64 {
	last := n.idx
	if len(n.path) > 0 {
		last = n.path[0]
	}
	if v, ok := w.linkSNR(last, 0); ok {
		return v
	}
	return -5
}
