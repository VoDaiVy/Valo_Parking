import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './i18n'
import { initTabSessionLifecycle } from './services/authStorage'
import App from './App.jsx'
import './styles/responsive.css'

initTabSessionLifecycle()

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
