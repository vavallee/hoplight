package diag

import (
	"testing"
	"time"

	"github.com/vavallee/hoplight/internal/store"
)

func TestParseNeighbors(t *testing.T) {
	got := ParseNeighbors("A1B2C3D4:120:22\r\n5e6f7a8b:3600:-10\nbogus\n")
	if len(got) != 2 || got[0].Prefix != "a1b2c3d4" || got[0].SNR != 5.5 || got[1].AgeS != 3600 || got[1].SNR != -2.5 {
		t.Fatalf("%+v", got)
	}
	if len(ParseNeighbors("-none-")) != 0 {
		t.Fatal("-none- not empty")
	}
}

func TestSummarize(t *testing.T) {
	s := Summarize("x", []TraceAttempt{
		{OK: true, SNRs: []float64{5, -2}, RTTms: 900},
		{OK: false},
		{OK: true, SNRs: []float64{7, -4}, RTTms: 1100},
		{OK: true, SNRs: []float64{6, 0}, RTTms: 1000},
	})
	if s.Attempts != 4 || s.Successes != 3 || len(s.HopStats) != 2 {
		t.Fatalf("%+v", s)
	}
	if h := s.HopStats[0]; h.Median != 6 || h.Min != 5 || h.Max != 7 || h.Mean != 6 {
		t.Fatalf("hop0 %+v", h)
	}
	if h := s.HopStats[1]; h.Median != -2 || h.Min != -4 || h.Max != 0 {
		t.Fatalf("hop1 %+v", h)
	}
	if s.RTT.Median != 1000 {
		t.Fatalf("rtt %+v", s.RTT)
	}
}

func TestLinkTestParams(t *testing.T) {
	key := "abababababababababababababababababababababababababababababababab"
	p := LinkTestParams{Repeater: key, Target: "37cf"}
	if err := p.normalize(30 * time.Second); err != nil {
		t.Fatal(err)
	}
	if p.TracesA != 3 || p.TracesB != 10 || p.SpacingSecs != 30 || p.DiscoverWaitSecs != 90 {
		t.Fatalf("defaults %+v", p)
	}
	bad := []LinkTestParams{
		{Repeater: key[:10]},
		{Repeater: key, Target: "abc"},
		{Repeater: key, Target: "37", TracesA: 15, TracesB: 10},
		{Repeater: key, SpacingSecs: 5},
	}
	for i, b := range bad {
		if err := b.normalize(30 * time.Second); err == nil {
			t.Errorf("case %d accepted: %+v", i, b)
		}
	}
}

func TestStatusDeltas(t *testing.T) {
	d := statusDeltas(map[string]any{"packets_recv": 10.0, "ts": 1.0, "x": "y"}, map[string]any{"packets_recv": 25.0, "ts": 9.0})
	if len(d) != 1 || d["packets_recv"] != 15 {
		t.Fatalf("%v", d)
	}
}

// Looking a prefix up twice must work whether it matches none, one or several
// repeaters.
func TestResolverRepeatedLookups(t *testing.T) {
	r := &resolver{byPrefix: map[string][]store.Contact{}, all: []store.Contact{
		{PublicKey: "aa11", Type: 2, LastSeen: 1},
		{PublicKey: "aa22", Type: 2, LastSeen: 2},
		{PublicKey: "bb33", Type: 3},
		{PublicKey: "cc44", Type: 1},
	}}
	for i := 0; i < 2; i++ {
		if id, amb, _ := r.resolve("FF"); id != "?ff" || amb {
			t.Fatalf("unknown: %s %v", id, amb)
		}
		if id, amb, _ := r.resolve("cc"); id != "?cc" || amb {
			t.Fatalf("chat nodes do not relay: %s %v", id, amb)
		}
		if id, amb, _ := r.resolve("bb"); id != "bb33" || amb {
			t.Fatalf("unique: %s %v", id, amb)
		}
		if id, amb, c := r.resolve("aa"); id != "aa22" || !amb || len(c) != 2 {
			t.Fatalf("ambiguous: %s %v %v", id, amb, c)
		}
	}
}
