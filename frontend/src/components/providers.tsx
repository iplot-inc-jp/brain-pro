'use client'

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { SessionProvider } from 'next-auth/react'
import { useState } from 'react'
import { ProjectProvider } from '@/contexts/ProjectContext'
import { RequestFailureNotice } from '@/components/request-failure-notice'
import { installRequestErrors } from '@/lib/request-errors'

// 画面の最初の通信に間に合うよう、描く前に入れる（開発中の読み直しで二重に入れない）
if (typeof window !== 'undefined' && !('brainProRequestErrors' in window)) {
  Object.assign(window, { brainProRequestErrors: installRequestErrors() })
}

export function Providers({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 60 * 1000, // 1 minute
            refetchOnWindowFocus: false,
          },
        },
      })
  )

  return (
    <SessionProvider>
      <QueryClientProvider client={queryClient}>
        <ProjectProvider>{children}</ProjectProvider>
        <RequestFailureNotice />
      </QueryClientProvider>
    </SessionProvider>
  )
}

