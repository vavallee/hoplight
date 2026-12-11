// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package protocol

import "testing"

// FuzzFrames feeds every companion-frame parser. Run with
// go test -fuzz FuzzFrames ./internal/meshcore/protocol
func FuzzFrames(f *testing.F) {
	for i := 0; i < 0x91; i++ {
		f.Add([]byte{byte(i), 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16})
		f.Add([]byte{byte(i)})
	}
	f.Fuzz(func(t *testing.T, b []byte) {
		if len(b) > 176 {
			return
		}
		_, _ = ParseDeviceInfo(b)
		_, _ = ParseSelfInfo(b)
		_, _ = ParseContact(b)
		_, _ = ParseSent(b)
		_, _ = ParseContactMsg(b)
		_, _ = ParseChannelMsg(b)
		_, _ = ParseChannelInfo(b)
		_, _ = ParseBattStorage(b)
		_, _ = ParseStats(b)
		_, _ = ParseTraceData(b)
		_, _ = ParsePathDiscovery(b)
		_, _ = ParseLogin(b)
		_, _ = ParsePrefixed(b)
		_, _ = ParseBinaryResponse(b)
		_, _ = ParseLogRx(b)
		_, _ = ParseSendConfirmed(b)
		_, _ = ParseControlData(b)
		_, _ = ParseDiscoverResp(b)
		_, _ = ParseAdvertPath(b)
		_, _ = ParseTuningParams(b)
		_ = ParseCustomVars(b)
		_, _ = ParseRepeaterStatus(b, false)
		_, _ = ParseRepeaterStatus(b, true)
		for _, n := range []int{0, 1, 6, 32} {
			_, _ = ParseNeighbours(b, n)
		}
		_ = ParseACL(b)
		_ = ParseOwnerInfo(b)
		_ = ParseLPP(b)
	})
}
