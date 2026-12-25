// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package mcpserver

import (
	"reflect"
	"testing"
)

func samplesAt(ts ...int64) []sample {
	out := make([]sample, len(ts))
	for i, t := range ts {
		out[i] = sample{ts: t, values: map[string]float64{"noise_floor": float64(t)}}
	}
	return out
}

func timestamps(ss []sample) []int64 {
	out := make([]int64, len(ss))
	for i, s := range ss {
		out[i] = s.ts
	}
	return out
}

func TestDownsampleKeepsEnds(t *testing.T) {
	got := timestamps(downsample(samplesAt(0, 1, 2, 3, 4, 5, 6, 7, 8, 9), 4))
	if want := []int64{0, 3, 6, 9}; !reflect.DeepEqual(got, want) {
		t.Errorf("downsample = %v, want %v", got, want)
	}
}

func TestDownsampleShortInputUnchanged(t *testing.T) {
	got := timestamps(downsample(samplesAt(1, 2, 3), 10))
	if want := []int64{1, 2, 3}; !reflect.DeepEqual(got, want) {
		t.Errorf("downsample = %v, want %v", got, want)
	}
}

func TestSummarize(t *testing.T) {
	ss := []sample{
		{ts: 1, values: map[string]float64{"noise_floor": -110, "packets_recv": 100}},
		{ts: 2, values: map[string]float64{"noise_floor": -104, "packets_recv": 150}},
		{ts: 3, values: map[string]float64{"noise_floor": -108}},
		{ts: 4, values: map[string]float64{"noise_floor": -100, "packets_recv": 400}},
	}
	got := summarize(ss)
	nf := got["noise_floor"]
	if nf.Min != -110 || nf.Max != -100 || nf.Median != -106 || nf.First != -110 || nf.Last != -100 || nf.Count != 4 {
		t.Errorf("noise_floor = %+v", nf)
	}
	pr := got["packets_recv"]
	if pr.Median != 150 || pr.First != 100 || pr.Last != 400 || pr.Count != 3 {
		t.Errorf("packets_recv = %+v", pr)
	}
	if _, ok := got["battery_mv"]; ok {
		t.Error("summary has a field with no samples")
	}
}
