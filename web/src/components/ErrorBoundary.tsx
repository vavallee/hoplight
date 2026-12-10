// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { Component, type ErrorInfo, type ReactNode } from 'react'

interface Props {
  children: ReactNode
  resetKey?: string
}
interface State {
  error: Error | null
  key?: string
}

/** Route-scoped boundary: a crash in one view leaves the shell usable. A
 * failed lazy chunk (after a deploy) offers a reload. */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null, key: this.props.resetKey }

  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    if (props.resetKey !== state.key) return { error: null, key: props.resetKey }
    return null
  }

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('view crashed', error, info.componentStack)
  }

  render() {
    const { error } = this.state
    if (!error) return this.props.children
    const chunk = /dynamically imported module|Loading chunk|Importing a module script failed/i.test(error.message)
    return (
      <div role="alert" className="mx-auto mt-10 max-w-lg rounded-lg border border-red-900/60 bg-red-950/30 p-4 text-sm">
        <p className="font-medium text-red-300">{chunk ? 'HopLight was updated' : 'This view crashed'}</p>
        <p className="mt-1 break-words text-red-200/80">{chunk ? 'Reload to fetch the new version.' : error.message}</p>
        <button type="button" onClick={() => window.location.reload()} className="mt-3 rounded-md bg-zinc-800 px-3 py-1.5 text-xs font-medium text-zinc-100 ring-1 ring-zinc-700 hover:bg-zinc-700">
          Reload
        </button>
      </div>
    )
  }
}
