// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { lazy, Suspense, type ComponentType, type LazyExoticComponent } from 'react'
import { Navigate, Route, Routes, useLocation } from 'react-router'
import { AuthProvider } from './auth/AuthContext'
import { RequireAuth } from './auth/RequireAuth'
import { LoadingBlock } from './components/Spinner'
import { ErrorBoundary } from './components/ErrorBoundary'
import { Shell } from './layout/Shell'
import { EmptyState } from './components/EmptyState'

// Every page is its own chunk; the map (maplibre) and topology (cytoscape)
// pull in large libraries that must stay out of the initial bundle.
const page = (f: () => Promise<{ default: ComponentType }>): LazyExoticComponent<ComponentType> => lazy(f)
const LoginPage = page(() => import('./features/login/LoginPage'))
const OverviewPage = page(() => import('./features/overview/OverviewPage'))
const MapPage = page(() => import('./features/map/MapPage'))
const TopologyPage = page(() => import('./features/topology/TopologyPage'))
const HealthPage = page(() => import('./features/health/HealthPage'))
const NodesPage = page(() => import('./features/nodes/NodesPage'))
const NodeDetailPage = page(() => import('./features/nodes/NodeDetailPage'))
const MessagesPage = page(() => import('./features/messages/MessagesPage'))
const PacketsPage = page(() => import('./features/packets/PacketsPage'))
const DiagnosticsPage = page(() => import('./features/diagnostics/DiagnosticsPage'))
const ChannelsPage = page(() => import('./features/channels/ChannelsPage'))
const RepeatersPage = page(() => import('./features/repeaters/RepeatersPage'))
const RadioPage = page(() => import('./features/radio/RadioPage'))
const AdminPage = page(() => import('./features/admin/AdminPage'))
const AccountPage = page(() => import('./features/account/AccountPage'))
const AboutPage = page(() => import('./features/about/AboutPage'))

function NotFound() {
  const loc = useLocation()
  return <EmptyState title="Page not found" hint={`Nothing lives at ${loc.pathname}.`} />
}

function Routed({ children }: { children: React.ReactNode }) {
  const loc = useLocation()
  return (
    <ErrorBoundary resetKey={loc.pathname}>
      <Suspense fallback={<LoadingBlock />}>{children}</Suspense>
    </ErrorBoundary>
  )
}

export function App() {
  return (
    <Routes>
      <Route
        path="/login"
        element={
          <Routed>
            <LoginPage />
          </Routed>
        }
      />
      <Route
        path="*"
        element={
          <AuthProvider>
            <RequireAuth>
              <Shell>
                <Routed>
                  <Routes>
                    <Route index element={<OverviewPage />} />
                    <Route path="map" element={<MapPage />} />
                    <Route path="topology" element={<TopologyPage />} />
                    <Route path="health" element={<HealthPage />} />
                    <Route path="nodes" element={<NodesPage />} />
                    <Route path="nodes/:key" element={<NodeDetailPage />} />
                    <Route path="nodes/:key/:tab" element={<NodeDetailPage />} />
                    <Route path="messages" element={<MessagesPage />} />
                    <Route path="messages/:conv" element={<MessagesPage />} />
                    <Route path="packets" element={<PacketsPage />} />
                    <Route path="diagnostics" element={<DiagnosticsPage />} />
                    <Route path="diagnostics/:tool" element={<DiagnosticsPage />} />
                    <Route path="diagnostics/:tool/:id" element={<DiagnosticsPage />} />
                    <Route path="channels" element={<ChannelsPage />} />
                    <Route path="repeaters" element={<RepeatersPage />} />
                    <Route path="radio" element={<RadioPage />} />
                    <Route path="admin" element={<Navigate to="/admin/users" replace />} />
                    <Route path="admin/:tab" element={<AdminPage />} />
                    <Route path="account" element={<AccountPage />} />
                    <Route path="about" element={<AboutPage />} />
                    <Route path="*" element={<NotFound />} />
                  </Routes>
                </Routed>
              </Shell>
            </RequireAuth>
          </AuthProvider>
        }
      />
    </Routes>
  )
}
