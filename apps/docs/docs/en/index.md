---
pageType: home

hero:
  name: ReqFreedom
  text: Dual-Channel Browser Request Debugger
  tagline: Native Chrome DNR 1:1 network rules and Page Patch fetch/XHR instrumentation in one fast, local-first workspace.
  image:
    src: /logo.svg
    alt: ReqFreedom logo
  actions:
    - theme: brand
      text: Get Started
      link: /guide/getting-started
    - theme: alt
      text: Explore Features
      link: /guide/features/block
    - theme: alt
      text: Architecture
      link: /guide/architecture

features:
  - title: Native Chrome DNR (1:1)
    details: Maps directly to chrome.declarativeNetRequest.Rule — all 6 actions and 20 condition fields, running natively across every frame with live RE2 regex validation and split JSON preview.
    icon: ⚡
  - title: Static, Dynamic & SSE Mocks
    details: Return custom status codes, headers, and bodies without waiting for backends. Rewrite real server responses in JS or stream auto / manual-step SSE events.
    icon: 🎭
  - title: Request Rewrite & GraphQL Match
    details: Patch fetch/XHR headers and bodies (replace, deep-merge JSON, or JS generator) and narrow matches by substring, regex, or GraphQL operationName.
    icon: 🩹
  - title: Throttling & Script Injection
    details: Simulate Fast 3G, Slow 3G, or custom latency and bandwidth limits, or inject custom JS and CSS at document_start or document_end.
    icon: ⏱️
  - title: Live Request Hit Log
    details: Inspect exactly which rule fired on every request, spot skipped matches (opaque responses or sync XHR), and jump directly back to the rule with highlight focus.
    icon: 📋
  - title: Productivity & Privacy First
    details: Built-in presets, cURL/HAR import, schema v6 JSON transfer with undo/redo, 10 UI languages, dark mode, and zero telemetry — everything stays locally in your browser.
    icon: 🔒
---
