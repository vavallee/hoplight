// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { cloneElement, isValidElement, type ReactElement, type ReactNode } from 'react'
import type { Permission } from '../api/types'
import { useAuth } from './AuthContext'
import { missingPermissionText } from './permissions'

interface GateProps {
  perm: Permission
  /** hide (default): render nothing / fallback. disable: render the child
   * disabled with a tooltip naming the missing permission. */
  mode?: 'hide' | 'disable'
  fallback?: ReactNode
  children: ReactNode
}

type DisableableProps = { disabled?: boolean; title?: string; 'aria-disabled'?: boolean }

/**
 * Gate renders children only when the user holds `perm`. In disable mode the
 * single child element is cloned with disabled + an explanatory tooltip, so
 * operators can see the control exists and why it is unavailable.
 */
export function Gate({ perm, mode = 'hide', fallback = null, children }: GateProps) {
  const { can } = useAuth()
  if (can(perm)) return <>{children}</>
  if (mode === 'hide') return <>{fallback}</>
  const title = missingPermissionText(perm)
  if (isValidElement(children)) {
    const el = children as ReactElement<DisableableProps>
    return (
      <span title={title} className="inline-flex" data-gated={perm}>
        {cloneElement(el, { disabled: true, title, 'aria-disabled': true })}
      </span>
    )
  }
  return (
    <span title={title} aria-disabled="true" className="opacity-50" data-gated={perm}>
      {children}
    </span>
  )
}
