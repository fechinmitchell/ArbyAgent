import { createRoot } from 'react-dom/client'
import App from './App.jsx'
import { keepUpToDate } from './update.js'
import './styles.css'

createRoot(document.getElementById('root')).render(<App />)
keepUpToDate()
