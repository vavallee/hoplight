// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { useContactIndex } from '../../../api/hooks'

/** Text label for a neighbour hash or key: its contact name when it resolves, else the prefix. */
export function usePeerLabel(): (peer: string) => string {
  const idx = useContactIndex()
  return (p: string) => {
    const c = idx.resolve(p)
    return c?.name ? c.name : p.slice(0, 8)
  }
}
