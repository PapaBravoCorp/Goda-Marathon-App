import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App.jsx'
import { captureLinkCode } from './utils/offer'
import { initClickTracking } from './utils/analytics'
import { initErrorReporting } from './utils/services/siteErrors'

// Uncaught errors, failed code or photo loads, and anything still queued from
// a visit when the site was unreachable: reported to Admin -> Health (0034).
// First, so it sees errors from everything after it.
initErrorReporting()

// A discount code carried by the link (?code=CLUB20), remembered before the
// first render so it reaches the registration form from whichever page the
// visitor landed on.
captureLinkCode()

// Contact (call, email, WhatsApp) and outbound link clicks, site-wide.
initClickTracking()

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
)
