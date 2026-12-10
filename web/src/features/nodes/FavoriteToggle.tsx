// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { useMutation, useQueryClient } from '@tanstack/react-query'
import clsx from 'clsx'
import { Star } from 'lucide-react'
import { api } from '../../api/client'
import { qk } from '../../api/queryKeys'
import type { Contact } from '../../api/types'
import { useCan } from '../../auth/AuthContext'
import { missingPermissionText } from '../../auth/permissions'
import { IconButton } from '../../components/Button'
import { useToast } from '../../components/Toast'

export function FavoriteToggle({ contact }: { contact: Contact }) {
  const can = useCan()
  const qc = useQueryClient()
  const toast = useToast()
  const allowed = can('messages:send')
  const m = useMutation({
    mutationFn: (fav: boolean) => api.patchContact(contact.public_key, { favorite: fav }),
    onSuccess: (c) => {
      qc.setQueryData(qk.contact(c.public_key), c)
      void qc.invalidateQueries({ queryKey: qk.contactsAll })
    },
    onError: (e) => toast.error('Could not update favourite', e),
  })
  const label = contact.favorite ? 'Remove from favourites' : 'Add to favourites'
  return (
    <IconButton
      label={allowed ? label : missingPermissionText('messages:send')}
      size="xs"
      disabled={!allowed || m.isPending}
      aria-pressed={contact.favorite}
      onClick={(e) => {
        e.stopPropagation()
        m.mutate(!contact.favorite)
      }}
    >
      <Star className={clsx('h-3.5 w-3.5', contact.favorite ? 'fill-amber-400 text-amber-400' : 'text-zinc-500')} />
    </IconButton>
  )
}
