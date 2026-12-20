// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Companion radio firmware (MeshCore, src/helpers/BaseSerialInterface.h) sizes its serial frame at 176 bytes.
 * MyMesh::logRxRaw in examples/companion_radio/MyMesh.cpp forwards a received packet only when
 * len + 3 <= MAX_FRAME_SIZE; the 3 bytes are the push code, SNR and RSSI.
 */
export const COMPANION_FRAME_BYTES = 176
export const MAX_REPORTED_PACKET_BYTES = COMPANION_FRAME_BYTES - 3

export const PACKET_LIMIT_NOTE = `The companion radio puts a packet in its raw packet log only if it is ${MAX_REPORTED_PACKET_BYTES} bytes or shorter. Longer packets are missing from the packet list and from every count and chart built from it. Messages the radio decrypts itself are delivered by other means and are not affected by this limit.`
