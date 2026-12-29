import { ThemeProvider } from 'next-themes'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import './lib/feedback' // copy, error and download feedback for every page

// A tab left open across an update asks for a tool's old code, which is gone: load the new version instead of a blank page.
// Once a minute at most, so a file that is really missing can't reload the page over and over.
addEventListener('vite:preloadError', () => {
  if (Date.now() - Number(sessionStorage.getItem('reloaded')) < 60_000) return
  sessionStorage.setItem('reloaded', String(Date.now()))
  location.reload()
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {/* scriptProps: next-themes renders a script meant for server-rendered pages. It never runs here, and React warns about
        it unless it's marked as data. */}
    <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange scriptProps={{ type: 'application/json' }}>
      <App />
    </ThemeProvider>
  </StrictMode>,
)
