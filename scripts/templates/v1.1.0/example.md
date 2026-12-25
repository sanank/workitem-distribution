WI#042
[sanan] [WI#017] - [role: owner]
[ana] [WI#009] - [role: assignee | since: 2026-04-14]
[raj] [WI#021] - [role: reviewer | since: 2026-04-15]
2026-04-13 14:30 IST
[workitem]
[prev: WI#041] | [next: WI#043]
1.1.0

[API Spec](docs/on-demand-seva-client-api-instructions.md)

Login API Slice

> Implement the login API redux slice with authentication endpoints, token management, and error handling for the client login page.

## Workitems

<a id="wi-1"></a>
- [ ] 1 Implement authentication API service layer
  &nbsp;&nbsp;`kind: work-item` | `priority: high`
<a id="wi-1-1"></a>
- [ ] 1.1 Create the login and token refresh API calls
  &nbsp;&nbsp;`kind: sub-workitem` | `priority: high` | `dependent`
<a id="wi-1-1-1"></a>
- [ ] 1.1.1 Implement POST /auth/login with email and password payload
  &nbsp;&nbsp;`kind: task` | `priority: high` | `dependent`
<a id="wi-1-1-2"></a>
- [ ] 1.1.2 Implement POST /auth/refresh with refresh token payload
  &nbsp;&nbsp;`kind: task` | `priority: high` | `dependent`
<a id="wi-1-2"></a>
- [ ] 1.2 Handle authentication error responses
  &nbsp;&nbsp;`kind: sub-workitem` | `priority: medium` | `dependent`
<a id="wi-1-2-1"></a>
- [ ] 1.2.1 Map API error codes to user-facing messages
  &nbsp;&nbsp;`kind: task` | `priority: medium` | `dependent`

<a id="wi-2"></a>
- [ ] 2 Implement the auth redux slice
  &nbsp;&nbsp;`kind: work-item` | `priority: high` | `dependent`
<a id="wi-2-1"></a>
- [ ] 2.1 Define slice state shape and async thunks
  &nbsp;&nbsp;`kind: sub-workitem` | `priority: high` | `dependent` | `annexure`
<a id="wi-2-1-1"></a>
- [ ] 2.1.1 Create loginThunk and refreshTokenThunk with loading and error states
  &nbsp;&nbsp;`kind: task` | `priority: high` | `dependent`
<a id="wi-2-1-2"></a>
- [ ] 2.1.2 Store access token in state and refresh token in secure storage
  &nbsp;&nbsp;`kind: task` | `priority: high` | `dependent`

<a id="wi-3"></a>
- [ ] 3 Wire the slice to the login form component
  &nbsp;&nbsp;`kind: work-item` | `priority: high` | `dependent`
<a id="wi-3-1"></a>
- [ ] 3.1 Connect form submission to loginThunk dispatch
  &nbsp;&nbsp;`kind: sub-workitem` | `priority: high` | `dependent`
<a id="wi-3-1-1"></a>
- [ ] 3.1.1 Dispatch login on form submit and redirect on success
  &nbsp;&nbsp;`kind: task` | `priority: high` | `dependent`
<a id="wi-3-1-2"></a>
- [ ] 3.1.2 Display error state from slice in the form UI
  &nbsp;&nbsp;`kind: task` | `priority: medium` | `dependent`

## Dependency Table

| Work Item | Depends on Work Items |
| --- | --- |
| [1.1](#wi-1-1) | [1](#wi-1) |
| [1.1.1](#wi-1-1-1) | [1.1](#wi-1-1) |
| [1.1.2](#wi-1-1-2) | [1.1.1](#wi-1-1-1) |
| [1.2](#wi-1-2) | [1.1.2](#wi-1-1-2) |
| [1.2.1](#wi-1-2-1) | [1.2](#wi-1-2) |
| [2](#wi-2) | [1.2.1](#wi-1-2-1) |
| [2.1](#wi-2-1) | [2](#wi-2) |
| [2.1.1](#wi-2-1-1) | [2.1](#wi-2-1) |
| [2.1.2](#wi-2-1-2) | [2.1.1](#wi-2-1-1) |
| [3](#wi-3) | [2.1.2](#wi-2-1-2) |
| [3.1](#wi-3-1) | [3](#wi-3) |
| [3.1.1](#wi-3-1-1) | [3.1](#wi-3-1) |
| [3.1.2](#wi-3-1-2) | [3.1.1](#wi-3-1-1) |

## Annexure/Task Description

> We need the login page to actually talk to the backend. Use the API spec in docs.
> Login should store the access token, refresh it when it expires, and show proper
> error messages (wrong password, locked account, server down).
>
> ## Notes
> Keep the refresh token out of redux state.

## Annexure/Technical Design

### Token Storage Strategy

Access tokens are stored in redux state (memory-only, cleared on page refresh).
Refresh tokens are stored in httpOnly cookies set by the API — the client never directly handles them.

### API Contract

```
POST /auth/login
Request:  { email: string, password: string }
Response: { accessToken: string, expiresIn: number, user: { id, name, email } }

POST /auth/refresh
Request:  (cookie-based, no body)
Response: { accessToken: string, expiresIn: number }
```

## Completion Checks

- [ ] Lint check
- [ ] Build check
- [ ] Sanity check
- [ ] Architecture decisions recorded in the KB, or none made

## Logs

| Date & Time (IST) | Summary |
| --- | --- |
| 2026-04-13 14:30 | WI created from login feature planning session |
| 2026-04-14 10:05 | ana joined as assignee |
| 2026-04-15 09:40 | raj joined as reviewer |

## Completion Note

