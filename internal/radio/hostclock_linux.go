// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package radio

import "syscall"

// hostClockSynced reports whether the kernel considers the host clock
// synchronised (NTP or similar). If it cannot be asked, as under a seccomp
// profile that forbids the call, the clock is assumed good.
func hostClockSynced() bool {
	const staUnsync, timeError = 0x40, 5
	var tx syscall.Timex // Modes 0: read only
	state, err := syscall.Adjtimex(&tx)
	if err != nil {
		return true
	}
	return state != timeError && tx.Status&staUnsync == 0
}
