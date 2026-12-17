# cURL & HAR Import

Open **More → Import rules** to access the unified import modal with three tabs: **ReqFreedom** (full JSON config), **cURL** (single rule draft), and **HAR** (batch mocks).

## Create a Rule from cURL

Switch to the **cURL** tab (or click **Add rule → Create from cURL** on a specific group), paste a cURL command copied from browser DevTools, and pick the target channel:

- **Page Patch · Mock Response (default)**: Extracts URL, HTTP method, and GraphQL `operationName` (when present) into a Mock Response draft.
- **Network DNR · Redirect**: Extracts `urlFilter` and lowercase `requestMethods` into a native DNR Redirect draft.

Clicking **Continue editing** opens the rule editor so you can adjust group, match rules, or actions — and even switch channels before saving.

> Commands are parsed statically and never executed. Shell pipes, variable expansion, config files, and `@file` local file reads are intentionally unsupported.

## Batch-Create Mocks from HAR

Switch to the **HAR** tab, drop or select a `.har` file (or paste HAR JSON directly), and click **Parse HAR**. ReqFreedom extracts text-based `fetch` / `XHR` responses into static Page Patch mock candidates:

- Preserves URL, HTTP method, status code, status text, response headers, and response body.
- Auto-detects JSON, HTML, XML, JavaScript, CSS, and plain text content types.
- Detects GraphQL `operationName` to distinguish operations sharing the same endpoint.
- Automatically unchecks duplicate URL + method + GraphQL operation entries so rules do not shadow each other.
- Skips binary assets, oversized payloads, and non-`fetch`/`XHR` resources.

Expand any candidate row to customize its rule name and full Page Patch settings inline before committing the whole batch atomically.

## Safe Enable Strategy

To prevent imported rules from hijacking live traffic unexpectedly:

- Creating a new group leaves the **group disabled** by default.
- Adding into an existing group leaves each **imported rule disabled** individually.

Check **Enable imported rules immediately** if you want imported rules active right away.

## XHR Mock Compatibility

Page Patch XHR mocks emulate standard response APIs — including `getResponseHeader()`, `getAllResponseHeaders()`, `status`, `statusText`, `responseURL`, text/JSON/Blob/ArrayBuffer `responseType`, and `HEADERS_RECEIVED` / `LOADING` / `DONE` ready states — while keeping `Set-Cookie` / `Set-Cookie2` hidden per browser spec.
