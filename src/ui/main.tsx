import { createRoot } from 'react-dom/client'
import { App } from './App'
import './app.css'

document.documentElement.dataset.platform = window.desk?.platform ?? (/Mac|iPhone|iPad/i.test(navigator.platform) ? 'darwin' : 'other')
createRoot(document.getElementById('root')!).render(<App />)
