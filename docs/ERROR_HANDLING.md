# MediStock — Error Handling Standard

## Consistent API Error Response Format

All API errors are handled by a centralized Express error middleware and return:

```json
{
  "success": false,
  "message": "Human-readable error summary",
  "error": "Human-readable error summary",
  "code": "MACHINE_READABLE_CODE",
  "errors": [],
  "correlationId": "corr_a1b2c3"
}
```

> **Note:** Both `message` and `error` carry the safe message string so existing frontend (`src/lib/api.ts`, which checks `data.error`) and standard API clients (`data.message`) work identically.

## Standard Error Codes & HTTP Statuses

| HTTP Status | `code` | When Used |
|---|---|---|
| `400` | `BAD_REQUEST` / `VALIDATION_ERROR` | Malformed input, Zod validation failure, invalid state/business argument |
| `401` | `UNAUTHORIZED` | Missing/expired/revoked session token, invalid login credentials, invalid MFA |
| `403` | `FORBIDDEN` | Role mismatch, missing `rxAuthorized`, unverified/suspended org, cross-tenant attempt |
| `404` | `NOT_FOUND` | Scoped resource or route not found (never leaks cross-tenant existence) |
| `409` | `CONFLICT` | Duplicate email/SKU/lot/payment ref, insufficient stock, concurrent conflict, already reversed |
| `422` | `UNPROCESSABLE_ENTITY` | Valid syntax but fails domain rule (e.g., expired batch release) |
| `429` | `RATE_LIMITED` | Exceeded sliding-window attempt threshold |
| `500` | `INTERNAL_ERROR` | Unexpected server/database error |

## Production Safety

- Never expose stack traces, Mongoose internal error objects, or database connection strings in API responses.
- Log full error context server-side with `correlationId` for operational investigation.
