# Request Body Match

Narrow rule matching beyond URL and HTTP method by inspecting the **request body** — essential for GraphQL endpoints where every query and mutation shares the same `POST /graphql` URL.

## How It Works

Because `declarativeNetRequest` has no access to request bodies, `bodyMatch` is exclusive to **Page Patch request rules** (`pagePatch.target: "request"`). After initial URL + method matching, the MAIN world interceptor reads the body once and evaluates `bodyMatch`. Rules without `bodyMatch` never pay the cost of reading request bodies.

> Applies only to page-initiated `fetch` and async `XMLHttpRequest`. Document injection (`insert-script`), navigations, and static resources do not support `bodyMatch`.

## Condition Fields (`condition.bodyMatch`)

| Field | Description |
| --- | --- |
| `bodyMatch.type` | `"contains"` (substring), `"regex"` (JavaScript RegExp), or `"graphql-operation"` (JSON `operationName`) |
| `bodyMatch.value` | Non-empty substring, regex pattern, or exact GraphQL `operationName` |

- **`contains`**: Matches whenever the serialized request body contains `value` (works on plain text, form data, or JSON).
- **`regex`**: Tests the serialized request body against a JavaScript regular expression.
- **`graphql-operation`**: Parses JSON bodies and checks exact `operationName` equality — including batched GraphQL arrays (matches if any operation in the batch matches).

## Example: Mock Only One GraphQL Operation

When `POST /api/graphql` serves both `ListItems` and `GetUser`, configure:

- **Match type**: `Contains` → `/api/graphql`
- **Methods**: `POST`
- **Body match**: `GraphQL operation name` → `GetUser`
- **Action**: Mock response (or Modify request / Throttle)

Only `GetUser` requests are intercepted; `ListItems` passes straight through to the server.
