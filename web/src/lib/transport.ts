// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

/** True when RadioState.endpoint (for example "tcp://192.0.2.10:5000") names a TCP radio. */
export function isTcpEndpoint(endpoint: string | undefined): boolean {
  return endpoint !== undefined && /^tcp:\/\//i.test(endpoint)
}
