'use client'

import React, { Suspense } from 'react'
import { useSearchParams } from 'next/navigation'

const Message = () => {
  const message = useSearchParams().get('message')
  return message ? <p className="text-sm text-center">{message}</p> : null
}

// A failed OAuth sign-in returns to this page with `?error=…&message=…`.
export const AuthMessage = () => (
  <Suspense>
    <Message />
  </Suspense>
)
