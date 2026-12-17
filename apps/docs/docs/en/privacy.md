# Privacy Policy

Effective date: July 24, 2026

ReqFreedom is a browser request debugging extension. This policy explains how the extension handles data when providing request blocking, redirection, URL and header modification, response mocking, throttling, request body rewriting, and JS/CSS injection.

## Data Processed Locally

When you create and enable rules, ReqFreedom processes the following data strictly locally in your browser to evaluate and apply matching rules:

- **Network metadata**: URLs, domains, and HTTP methods of pages and requests, used to match rules and determine scope.
- **Request activity**: Network requests initiated by web pages, used to block, redirect, throttle, or apply other enabled rules.
- **Website content**: Request headers, response headers, request bodies, and response bodies for matched requests when needed to apply mocks, header rules, request rewrites, or dynamic user functions.

All processing happens exclusively on your device to execute your enabled rules. ReqFreedom does not build persistent browsing histories or archive request/response payloads.

## Local Configuration Storage

Your rule groups, rules, global switch state, and rules or mock bodies imported from JSON, cURL, or HAR files are stored locally in browser extension storage (`chrome.storage.local` / `chrome.storage.session`). Imported content is never sent to external servers, and you can export, modify, or delete it inside the extension at any time.

## Data We Do Not Collect or Share

ReqFreedom does **not** upload, sell, rent, or share rule configurations, network records, request/response bodies, page content, or user activity to developer servers or third parties. The extension contains no analytics, telemetry, advertising, or tracking services, and never uses data for ad targeting, creditworthiness, or lending.

ReqFreedom does not intentionally collect personal identity, health, financial/payment, authentication, personal communication, or location data. If a rule you configure matches a request or response containing such data, it is processed strictly locally and transiently to apply your rule and is never transmitted to the developer or any third party.

## User-Configured Code

ReqFreedom allows you to write JavaScript inside rules for dynamic mocks, dynamic request rewrites, or page script injection. That code runs strictly locally on pages matching your own rules; ReqFreedom never downloads or executes remotely hosted JavaScript or WebAssembly.

Use rules and custom code only on sites and debugging environments you are authorized to inspect, and review any code before enabling imported rules.

## Data Security & Limited Use

ReqFreedom uses locally processed data solely to deliver and maintain the user-facing request debugging functionality described above. It never uses data for unrelated purposes and never sells or transfers user data.

ReqFreedom's use of information received from browser APIs complies with the [Chrome Web Store User Data Policy](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq), including the Limited Use requirements.

## Policy Updates

If this policy changes materially, the effective date and terms will be updated on this page. Continued use of the extension indicates your acknowledgement of the updated policy.
