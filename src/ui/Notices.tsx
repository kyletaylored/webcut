import { Notification } from '@mantine/core'
import { useEffect } from 'react'
import { dismissNotice, useStudio, type Notice } from '../app/store'

const COLORS = { info: 'cyan', warning: 'yellow', error: 'red' } as const

function NoticeCard({ notice }: { notice: Notice }) {
  const { id, tone, title, message } = notice
  useEffect(() => {
    const timer = setTimeout(() => dismissNotice(id), tone === 'info' ? 5000 : 9000)
    return () => clearTimeout(timer)
  }, [id, tone])
  return (
    <Notification
      withBorder
      color={COLORS[tone]}
      title={title}
      closeButtonProps={{ 'aria-label': 'Dismiss' }}
      onClose={() => dismissNotice(id)}
    >
      {message}
    </Notification>
  )
}

export function Notices() {
  const notices = useStudio((s) => s.notices)
  return (
    <div className="notices" role="status">
      {notices.map((notice) => (
        <NoticeCard key={notice.id} notice={notice} />
      ))}
    </div>
  )
}
