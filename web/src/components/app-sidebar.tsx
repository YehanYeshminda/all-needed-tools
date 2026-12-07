import { Wrench } from 'lucide-react'
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  useSidebar,
} from '@/components/ui/sidebar'
import { gsap, useGSAP } from '@/lib/gsap'
import { Link, usePath } from '@/lib/router'
import { APP_NAME, toolsByCategory } from '@/tools'

export function AppSidebar() {
  const path = usePath()
  const { setOpenMobile } = useSidebar()
  const close = () => setOpenMobile(false)

  // The icon of the tool you just switched to gives a small pop.
  useGSAP(() => {
    gsap.fromTo(
      '[data-sidebar="menu-button"][data-active="true"] svg',
      { scale: 0.6, rotate: -20 },
      { scale: 1, rotate: 0, duration: 0.5, ease: 'back.out(3)' },
    )
  }, [path])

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
        {toolsByCategory.map(({ category, tools }) => (
          <SidebarGroup key={category}>
            <SidebarGroupLabel>{category}</SidebarGroupLabel>
            <SidebarMenu>
              {tools.map((t) => (
                <SidebarMenuItem key={t.path}>
                  <SidebarMenuButton asChild isActive={path === t.path} tooltip={t.name}>
                    <Link href={t.path} onClick={close}>
                      <t.icon />
                      <span>{t.name}</span>
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroup>
        ))}
      </SidebarContent>
      <SidebarRail />
    </Sidebar>
  )
}
