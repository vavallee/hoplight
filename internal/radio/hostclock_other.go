// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

//go:build !linux

package radio

// hostClockSynced cannot be determined here, so the clock is assumed good.
func hostClockSynced() bool { return true }
