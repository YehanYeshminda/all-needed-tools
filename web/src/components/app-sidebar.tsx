import { Settings, Wrench } from 'lucide-react'
import { useEffect, useState } from 'react'
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  useSidebar,
} from '@/components/ui/sidebar'
import { loadLimits } from '@/lib/api'
import { gsap, useGSAP } from '@/lib/gsap'
import { Link, usePath } from '@/lib/router'
import { useSettings } from '@/lib/settings'
import { cn } from '@/lib/utils'
import { APP_NAME, tools, toolsByCategory, type Tool } from '@/tools'

export function AppSidebar() {
  const path = usePath()
  const { pinned } = useSettings()
  const { setOpenMobile } = useSidebar()
  const close = () => setOpenMobile(false)
  const pinnedTools = pinned.map((p) => tools.find((t) => t.path === p)).filter((t) => t !== undefined)

  // The icon of the tool you just switched to gives a small pop.
  useGSAP(() => {
    gsap.fromTo(
      '[data-sidebar="menu-button"][data-active="true"] svg',
      { scale: 0.6, rotate: -20 },
      { scale: 1, rotate: 0, duration: 0.5, ease: 'back.out(3)' },
    )
  }, [path])

  const item = (t: Tool) => (
    <SidebarMenuItem key={t.path}>
      <SidebarMenuButton
        asChild
        isActive={path === t.path}
        tooltip={t.name}
        data-cat={t.category}
        className="[&>svg]:text-(--cat) data-active:bg-(--cat)/12"
      >
        <Link href={t.path} onClick={close}>
          <t.icon />
          <span>{t.name}</span>
        </Link>
      </SidebarMenuButton>
    </SidebarMenuItem>
  )

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="lg" asChild>
              <Link href="/" onClick={close}>
                <div className="flex aspect-square size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
                  <Wrench className="size-4" />
                </div>
                <div className="grid flex-1 text-left leading-tight">
                  <span className="truncate font-semibold">{APP_NAME}</span>
                  <span className="truncate text-xs text-muted-foreground">Everyday tools, fast</span>
                </div>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent>
        {pinnedTools.length > 0 && (
          <SidebarGroup>
            <SidebarGroupLabel>Pinned</SidebarGroupLabel>
            <SidebarMenu>{pinnedTools.map(item)}</SidebarMenu>
          </SidebarGroup>
        )}
        {toolsByCategory.map(({ category, tools }) => (
          <SidebarGroup key={category}>
            <SidebarGroupLabel>{category}</SidebarGroupLabel>
            <SidebarMenu>{tools.map(item)}</SidebarMenu>
          </SidebarGroup>
        ))}
      </SidebarContent>
      <SidebarFooter>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton asChild isActive={path === '/settings'} tooltip="Settings">
              <Link href="/settings" onClick={close}>
                <Settings />
                <span>Settings</span>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
          <ApiStatus />
        </SidebarMenu>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  )
}

type Health = { ok: boolean; ms?: number; version?: string }

/** Live server status: checked every 30 s, when the window regains focus, or on click. */
function ApiStatus() {
  const [health, setHealth] = useState<Health | null>(null)

  async function check() {
    const start = performance.now()
    try {
      const res = await fetch('/api/health', { cache: 'no-store' })
      const body = await res.json()
      setHealth({ ok: res.ok, ms: Math.round(performance.now() - start), version: body.version })
      if (res.ok) loadLimits() // in case the server was down when the app loaded
    } catch {
      setHealth({ ok: false })
    }
  }

  useEffect(() => {
    check()
    const timer = setInterval(check, 30_000)
    addEventListener('focus', check)
    return () => {
      clearInterval(timer)
      removeEventListener('focus', check)
    }
  }, [])

  const label = !health ? 'Checking server…' : health.ok ? `Server online · ${health.ms} ms` : 'Server offline'
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        tooltip={health?.ok ? `${label} · v${health.version}` : `${label}. Click to check again.`}
        onClick={check}
        className="text-xs text-muted-foreground"
      >
        <span className="flex size-4 items-center justify-center">
          <span
            className={cn(
              'size-2 rounded-full',
              !health ? 'bg-muted-foreground/50' : health.ok ? 'bg-emerald-500 shadow-[0_0_6px_rgb(16_185_129/0.7)]' : 'bg-red-500',
            )}
          />
        </span>
        <span role="status">{label}</span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  )
}
