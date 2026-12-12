# ViralLens API Error Format

All ViralLens REST endpoints return errors using a single standardized JSON envelope defined in `@virallens/shared` (`apiErrorResponseSchema`).

## Error Envelope

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Request validation failed",
    "details": [
      {
        "field": "versionId",
        "code": "custom",
        "message": "versionId cannot be specified without documentId"
      }
    ],
    "requestId": "req_01J..."
  }
}
```

### Fields

| Field | Type | Required | Description |
|---|---|---|---|
| `error.code` | `ApiErrorCode` | Yes | Machine-readable error code from `API_ERROR_CODES`. |
| `error.message` | `string` | Yes | Human-readable summary safe to display or log. |
| `error.details` | `ApiErrorDetail[]` | No | Optional field-level validation issues. |
| `error.details[].field` | `string` | No | Dot-delimited path of the invalid field (omitted for root-level issues). |
| `error.details[].code` | `string` | Yes | Issue code (for example, Zod issue code). |
| `error.details[].message` | `string` | Yes | Safe validation message for that field. |
| `error.requestId` | `string` | No | Optional correlation ID for tracing server logs. |

## Privacy & Redaction Rules

- Validation errors **must never** echo raw input values (`received`, `value`, `input`), passwords, session tokens, signed URLs, or document contents.
- `formatZodValidationDetails` and `createValidationErrorResponse` in `@virallens/shared` strip all raw values and emit only `{ field, code, message }`.

## Standardized Error Codes

| Code | HTTP Status | When Used |
|---|---|---|
| `BAD_REQUEST` | `400` | Malformed JSON or syntactically invalid request. |
| `VALIDATION_ERROR` | `400` | Request body, query, or route params failed schema validation. |
| `INVALID_CHAT_SCOPE` | `400` | Invalid document/version scope combination (e.g., `versionId` without `documentId`). |
| `UNAUTHORIZED` | `401` | Missing, expired, or invalid authentication session/token. |
| `FORBIDDEN` | `403` | Authenticated user is not allowed to access the requested action/resource. |
| `NOT_FOUND` | `404` | Resource does not exist or is not owned by the authenticated user. |
| `CONFLICT` | `409` | Resource state conflict (e.g., duplicate email on signup). |
| `VERSION_NOT_READY` | `409` | Requested document version has not reached `COMPLETED` status. |
| `PAYLOAD_TOO_LARGE` | `413` | Uploaded file exceeds `MAX_DOCUMENT_FILE_SIZE_BYTES`. |
| `UNSUPPORTED_MEDIA_TYPE` | `415` | Uploaded file MIME type or content is not a supported PDF. |
| `UNPROCESSABLE_ENTITY` | `422` | Semantically invalid request that passed basic syntax checks. |
| `INSUFFICIENT_EVIDENCE` | `422` | Retrieval did not find sufficient grounded evidence to answer. |
| `PROCESSING_FAILED` | `422` | Document version processing failed. |
| `RATE_LIMITED` | `429` | Too many requests in the current window. |
| `INTERNAL_ERROR` | `500` | Unexpected server failure. |
| `DELETION_INCOMPLETE` | `500` | Cross-system deletion could not complete and requires retry. |
| `SERVICE_UNAVAILABLE` | `503` | Upstream dependency (database, storage, LLM) is temporarily unavailable. |
