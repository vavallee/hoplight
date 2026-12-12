// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package metrics

import (
	"context"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/vavallee/hoplight/internal/events"
	"github.com/vavallee/hoplight/internal/meshcore/protocol"
)

func TestRepeaterStatusAndTelemetryGauges(t *testing.T) {
	m := New()
	key := strings.Repeat("cd", 32)
	ctx := context.Background()
	m.observeReported(ctx, events.Event{Type: events.StatusResult, Data: map[string]any{"public_key": key, "status": &protocol.RepeaterStatus{BatteryMV: 3900, NoiseFloor: -110}}})
	m.observeReported(ctx, events.Event{Type: events.TelemetryResult, Data: map[string]any{"public_key": key, "values": []protocol.LPPValue{{Channel: 1, Name: "temperature", Unit: "°C", Value: 21.5}}}})
	rec := httptest.NewRecorder()
	m.Handler().ServeHTTP(rec, httptest.NewRequest("GET", "/metrics", nil))
	body := rec.Body.String()
	for _, want := range []string{
		`hoplight_repeater_battery_v{name="",node="cdcdcdcdcdcd"} 3.9`,
		`hoplight_repeater_noise_floor_dbm{name="",node="cdcdcdcdcdcd"} -110`,
		`hoplight_telemetry_value{channel="1",field="value",name="",node="cdcdcdcdcdcd",sensor="temperature",unit="°C"} 21.5`,
	} {
		if !strings.Contains(body, want) {
			t.Errorf("missing %s", want)
		}
	}
}
