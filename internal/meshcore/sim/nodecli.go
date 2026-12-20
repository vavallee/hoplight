// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package sim

import (
	"fmt"
	"strconv"
	"strings"
	"time"
)

// nodeSettings holds the repeater settings a remote CLI can read and change.
// Reply formats and ranges follow CommonCLI.cpp and CommonRadioPrefs.cpp of
// the MeshCore repeater firmware at tag repeater-v1.19.0.
type nodeSettings struct {
	freq, bw                  float64
	sf, cr                    int
	tx                        int
	repeatOff                 bool
	advertMin, floodAdvertHrs int
	floodMax                  int
	rxDelay, txDelay          float64
	directTxDelay, af         float64
	agc                       int
	hashMode                  int
	denied                    []string
	allowed                   []string
}

func (r *Radio) settingsOf(nd *node) *nodeSettings {
	if nd.cfg == nil {
		nd.cfg = &nodeSettings{
			freq: float64(r.prefs.freqKHz) / 1000, bw: float64(r.prefs.bwHz) / 1000, sf: int(r.prefs.sf), cr: int(r.prefs.cr),
			tx: 22, advertMin: 120, floodAdvertHrs: 12, floodMax: 64,
			txDelay: 0.5, directTxDelay: 0.2, af: 1,
			allowed: []string{"*"},
		}
	}
	return nd.cfg
}

// fwFloat formats like the firmware's StrHelper::ftoa: no trailing zeros, at
// least one decimal.
func fwFloat(v float64) string {
	s := strconv.FormatFloat(v, 'f', 3, 64)
	s = strings.TrimRight(s, "0")
	if strings.HasSuffix(s, ".") {
		s += "0"
	}
	return s
}

// fwInt mimics atoi: the leading integer of s, 0 when there is none.
func fwInt(s string) int {
	s = strings.TrimSpace(s)
	end := 0
	for end < len(s) && (s[end] >= '0' && s[end] <= '9' || end == 0 && (s[end] == '-' || s[end] == '+')) {
		end++
	}
	n, _ := strconv.Atoi(s[:end])
	return n
}

func fwNumber(s string) (float64, bool) {
	s = strings.TrimSpace(s)
	f, err := strconv.ParseFloat(s, 64)
	return f, err == nil && s != ""
}

// nodeConfigCLI answers the get and set commands, clock sync and region list.
// ok is false when the command is not one of them.
func (r *Radio) nodeConfigCLI(nd *node, cmd string) (out string, ok bool) {
	c := r.settingsOf(nd)
	onOff := func(b bool) string { return map[bool]string{true: "on", false: "off"}[b] }
	switch {
	case cmd == "clock sync":
		if nd.skew < 0 {
			nd.skew = 1 // the firmware sets the sender's time plus one second
			return "OK - clock set: " + r.now().Add(time.Second).UTC().Format("15:04 - 2/1/2006 UTC"), true
		}
		return "ERR: clock cannot go backwards", true
	case cmd == "region list allowed":
		return strings.Join(c.allowed, ","), true
	case cmd == "region list denied":
		if len(c.denied) == 0 {
			return "-none-", true
		}
		return strings.Join(c.denied, ","), true
	case strings.HasPrefix(cmd, "region list"):
		return "Err - use 'allowed' or 'denied'", true
	case strings.HasPrefix(cmd, "get "):
		return r.nodeGet(nd, c, strings.TrimPrefix(cmd, "get "), onOff), true
	case strings.HasPrefix(cmd, "set "):
		return r.nodeSet(nd, c, strings.TrimPrefix(cmd, "set ")), true
	}
	return "", false
}

func (r *Radio) nodeGet(nd *node, c *nodeSettings, key string, onOff func(bool) string) string {
	switch key {
	case "name":
		return "> " + nd.name
	case "owner.info":
		return "> " + nd.owner
	case "radio":
		return fmt.Sprintf("> %s,%s,%d,%d", fwFloat(c.freq), strings.TrimSuffix(fwFloat(c.bw), ".0"), c.sf, c.cr)
	case "tx":
		return "> " + strconv.Itoa(c.tx)
	case "radio.rxgain":
		return "> on"
	case "repeat":
		return "> " + onOff(!c.repeatOff)
	case "advert.interval":
		return "> " + strconv.Itoa(c.advertMin/2*2)
	case "flood.advert.interval":
		return "> " + strconv.Itoa(c.floodAdvertHrs)
	case "flood.max":
		return "> " + strconv.Itoa(c.floodMax)
	case "agc.reset.interval":
		return "> " + strconv.Itoa(c.agc)
	case "path.hash.mode":
		return "> " + strconv.Itoa(c.hashMode)
	case "rxdelay":
		return "> " + fwFloat(c.rxDelay)
	case "txdelay":
		return "> " + fwFloat(c.txDelay)
	case "direct.txdelay":
		return "> " + fwFloat(c.directTxDelay)
	case "af":
		return "> " + fwFloat(c.af)
	}
	return "??: " + key
}

func (r *Radio) nodeSet(nd *node, c *nodeSettings, rest string) string {
	key, val, _ := strings.Cut(rest, " ")
	// Real firmware compares the command prefix and ignores a missing value as 0.
	rangeF := func(dst *float64, lo, hi float64, msg string) string {
		if f, ok := fwNumber(val); ok && f >= lo && f <= hi {
			*dst = f
			return "OK"
		}
		return msg
	}
	switch key {
	case "name":
		if strings.ContainsAny(val, `[]\:,?*`) {
			return "Error, bad chars"
		}
		if len(val) > 31 {
			val = val[:31]
		}
		nd.name = val
		return "OK"
	case "radio":
		p := strings.Split(val, ",")
		if len(p) != 4 {
			return "Error, invalid radio params"
		}
		f, ok1 := fwNumber(p[0])
		bw, ok2 := fwNumber(p[1])
		sf, cr := fwInt(p[2]), fwInt(p[3])
		if !ok1 || !ok2 || f < 150 || f > 2500 || bw < 7 || bw > 500 || sf < 5 || sf > 12 || cr < 5 || cr > 8 {
			return "Error, invalid radio params"
		}
		c.freq, c.bw, c.sf, c.cr = f, bw, sf, cr
		return "OK - reboot to apply"
	case "tx":
		c.tx = fwInt(val)
		return "OK"
	case "repeat":
		c.repeatOff = strings.HasPrefix(val, "off")
		if c.repeatOff {
			return "OK - repeat is now OFF"
		}
		return "OK - repeat is now ON"
	case "advert.interval":
		m := fwInt(val)
		if m > 0 && m < 60 || m > 240 {
			return "Error: interval range is 60-240 minutes"
		}
		c.advertMin = m
		return "OK"
	case "flood.advert.interval":
		h := fwInt(val)
		if h > 0 && h < 3 || h > 168 {
			return "Error: interval range is 3-168 hours"
		}
		c.floodAdvertHrs = h
		return "OK"
	case "flood.max":
		m := fwInt(val)
		if m < 0 || m > 64 {
			return "Error, max 64"
		}
		c.floodMax = m
		return "OK"
	case "rxdelay":
		return rangeF(&c.rxDelay, 0, 20, "Error, must be 0-20")
	case "txdelay":
		return rangeF(&c.txDelay, 0, 2, "Error, must be 0-2")
	case "direct.txdelay":
		return rangeF(&c.directTxDelay, 0, 2, "Error, must be 0-2")
	case "af":
		return rangeF(&c.af, 0, 9, "ERROR: af must be 0-9")
	case "agc.reset.interval":
		s := min(max(fwInt(val), 0), 255*4)
		c.agc = s / 4 * 4
		return fmt.Sprintf("OK - interval rounded to %d", c.agc)
	case "path.hash.mode":
		m := fwInt(val)
		if m < 0 || m > 2 {
			return "Error, must be 0,1, or 2"
		}
		c.hashMode = m
		return "OK"
	}
	return "OK"
}
