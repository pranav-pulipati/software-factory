import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/inter/opsz.css'
import '@fontsource-variable/source-code-pro/wght.css'
import './styles/base.css'
import './styles/views.css'
import './styles/glass.css'
import './styles/tree.css'
import './styles/report.css'
import './styles/anatomy.css'
import './styles/halls.css'
import './styles/shell.css'
import './styles/colour.css'
import './styles/live.css'
import './styles/lanes.css'
import './styles/way.css'
import './styles/home.css'
import './styles/settings.css'
import { takeToken } from './api.ts'
import { inWindow } from './room.tsx'
import { App } from './App.tsx'

// The desktop shows through a window of its own; a browser has only the room.
if (inWindow) document.documentElement.classList.add('see-through')
takeToken()
window.addEventListener('hashchange', takeToken)
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
