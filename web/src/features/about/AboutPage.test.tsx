// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import AboutPage from './AboutPage'

function mount(info: unknown, status = 200) {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(info), { status, headers: { 'Content-Type': 'application/json' } })))
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <AboutPage />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

afterEach(() => vi.unstubAllGlobals())

describe('AboutPage', () => {
  it('shows the version and commit the server reports', async () => {
    mount({ name: 'HopLight', version: '0.1.0-alpha.1', commit: '7e8e34be530e70ab3d22eae0faee08154137269c', openapi: '/api/v1/openapi.yaml' })
    expect(await screen.findByText('0.1.0-alpha.1')).toBeInTheDocument()
    expect(screen.getByText('7e8e34be530e70ab3d22eae0faee08154137269c')).toBeInTheDocument()
    expect(screen.getByText('Pre-release')).toBeInTheDocument()
  })

  it('links a tagged version to its release notes', async () => {
    mount({ name: 'HopLight', version: '0.1.0-alpha.1', commit: '7e8e34be530e70ab3d22eae0faee08154137269c', openapi: '/api/v1/openapi.yaml' })
    const link = await screen.findByRole('link', { name: /release notes/i })
    expect(link).toHaveAttribute('href', 'https://github.com/vavallee/hoplight/releases/tag/v0.1.0-alpha.1')
    expect(link).toHaveAttribute('rel', expect.stringContaining('noopener'))
  })

  it('has no release notes link for a rolling build', async () => {
    mount({ name: 'HopLight', version: 'edge', commit: '7e8e34be530e70ab3d22eae0faee08154137269c', openapi: '/api/v1/openapi.yaml' })
    expect(await screen.findByText('Rolling build of main')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /release notes/i })).toBeNull()
  })

  it('links the project, its issue tracker, the API description and the licence', async () => {
    mount({ name: 'HopLight', version: 'dev', commit: 'unknown', openapi: '/api/v1/openapi.yaml' })
    await screen.findByText('Local build')
    expect(screen.getByRole('link', { name: /report an issue/i })).toHaveAttribute('href', 'https://github.com/vavallee/hoplight/issues')
    expect(screen.getByRole('link', { name: /source code/i })).toHaveAttribute('href', 'https://github.com/vavallee/hoplight')
    expect(screen.getByRole('link', { name: /api description/i })).toHaveAttribute('href', '/api/v1/openapi.yaml')
    expect(screen.getByText(/GPL-3\.0-or-later/)).toBeInTheDocument()
  })

  it('says so when the server cannot be asked', async () => {
    mount({ error: 'boom' }, 500)
    expect(await screen.findByText(/could not read the version/i)).toBeInTheDocument()
  })
})
