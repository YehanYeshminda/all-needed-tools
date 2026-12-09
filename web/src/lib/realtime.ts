import { RealtimeClient } from '@supabase/realtime-js'

/** A Supabase Realtime client from the server's settings (the publishable key, public by design), or null if it has none. */
export async function realtimeClient() {
  const { realtime } = (await (await fetch('/api/config')).json()) as { realtime: { url: string; key: string } | null }
  return realtime ? new RealtimeClient(`${realtime.url.replace(/^http/, 'ws')}/realtime/v1`, { params: { apikey: realtime.key } }) : null
}
