// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * The name of the repeater this page is about, in one colour wherever it
 * appears, so "who hears whom" can be read by looking for the blue name.
 */
export function SelfName({ children }: { children: string }) {
  return (
    <span data-self="" className="font-medium text-sky-300" title="This repeater, the one this page is about">
      {children}
    </span>
  )
}
