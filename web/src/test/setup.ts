// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import '@testing-library/jest-dom/vitest'
import { afterEach } from 'vitest'
import { cleanup } from '@testing-library/react'

afterEach(() => {
  cleanup()
})
