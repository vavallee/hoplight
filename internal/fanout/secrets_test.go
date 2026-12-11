// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package fanout

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestRedactAndMergeRoundTrip(t *testing.T) {
	for name, cfg := range map[string]string{
		"mqtt":    `{"broker":"tcp://user:hunter2@mqtt.example:1883","password":"s3cret","events":["message.dm"]}`,
		"webhook": `{"url":"https://hooks.example/services/T0/SECRETPATH?k=hunter2","secret":"s3cret","events":["message.dm"]}`,
		"apprise": `{"url":"http://apprise:8000/notify/SECRETPATH","urls":["tgram://123456:s3cret/42","discord://hunter2/x"],"events":["message.dm"]}`,
	} {
		red := RedactConfig(json.RawMessage(cfg))
		for _, leak := range []string{"hunter2", "s3cret", "SECRETPATH"} {
			if strings.Contains(string(red), leak) {
				t.Errorf("%s: %q visible in %s", name, leak, red)
			}
		}
		got, err := MergeSecrets(red, json.RawMessage(cfg))
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		var a, b any
		_ = json.Unmarshal(got, &a)
		_ = json.Unmarshal([]byte(cfg), &b)
		ja, _ := json.Marshal(a)
		jb, _ := json.Marshal(b)
		if string(ja) != string(jb) {
			t.Errorf("%s: round trip gave %s", name, ja)
		}
	}
}

func TestSecretsDoNotFollowANewDestination(t *testing.T) {
	old := json.RawMessage(`{"broker":"tcp://mqtt.good.example:1883","password":"s3cret"}`)
	for _, in := range []string{
		`{"broker":"tcp://attacker.example:1883","password":"********"}`,
		`{"broker":"ssl://mqtt.good.example:1883","password":"********"}`,
		`{"broker":"tcp://mqtt.good.example:2000","password":"********"}`,
	} {
		if got, err := MergeSecrets(json.RawMessage(in), old); err == nil {
			t.Errorf("%s merged to %s", in, got)
		}
	}
	apprise := json.RawMessage(`{"url":"http://apprise:8000/notify","urls":["tgram://123456:s3cret/42"]}`)
	if got, err := MergeSecrets(json.RawMessage(`{"url":"http://attacker.example/notify","urls":["tgram://********#0"]}`), apprise); err == nil {
		t.Errorf("targets merged to %s", got)
	}
}

func TestScrubURLs(t *testing.T) {
	got := ScrubURLs(`Post "https://hooks.example/services/SECRETPATH": dial tcp: refused; tcp://u:hunter2@mqtt.example:1883`)
	for _, leak := range []string{"SECRETPATH", "hunter2"} {
		if strings.Contains(got, leak) {
			t.Errorf("%q visible in %s", leak, got)
		}
	}
}

func TestLookAlikeKeysAreRefused(t *testing.T) {
	for _, cfg := range []string{
		`{"events":["message"],"broker":"tcp://a:1883","bro\u212Aer":"tcp://b:1883"}`,
		`{"events":["message"],"broker":"tcp://a:1883","Broker":"tcp://b:1883"}`,
		`{"events":["message"],"broker":"tcp://a:1883","url":"tcp://a:1883"}`,
	} {
		if err := checkKeys("mqtt", json.RawMessage(cfg)); err == nil {
			t.Errorf("accepted %s", cfg)
		}
	}
	if err := checkKeys("webhook", json.RawMessage(`{"events":["message"],"channels":[],"url":"https://h","secret":"s"}`)); err != nil {
		t.Error(err)
	}
}

func TestRedactionIgnoresKeyCase(t *testing.T) {
	got := string(RedactConfig(json.RawMessage(`{"Secret":"hunter2","URL":"https://h/key123","Urls":["tgram://token456"]}`)))
	for _, leak := range []string{"hunter2", "key123", "token456"} {
		if strings.Contains(got, leak) {
			t.Errorf("%s in %s", leak, got)
		}
	}
}
