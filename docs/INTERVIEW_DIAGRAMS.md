# Interview Diagrams

Mermaid diagrams for explaining CYBERHUD_COMMAND in interviews. Paste any block into GitHub Markdown or https://mermaid.live.

---

## 1. High-Level System Architecture

```mermaid
flowchart LR
  subgraph Browser["Browser - React + Vite"]
    UI["Pages / Components"]
    RTK["Redux Toolkit<br/>Auth State"]
    AX["Axios API Client<br/>401 refresh interceptor"]
    R3F["Three.js / R3F<br/>CyberCore 3D Scene"]
    GM["Google Maps ZoneMap<br/>keyless tactical fallback"]
    SC["Socket.io Client"]
  end

  subgraph Edge["Serving Layer"]
    NX["Nginx<br/>static frontend + /api proxy"]
  end

  subgraph Server["Express 5 Backend"]
    SEC["Helmet, CORS, rate limit<br/>request ID, Pino logs, metrics"]
    SAN["Input sanitizer + Joi validators"]
    PROT["protect: verify JWT + active status"]
    RBAC["authorize / authorizeAtLeast"]
    API["REST Routes<br/>auth, users, battles, themes, admin"]
    WS["Socket.io Server<br/>JWT handshake + battle rooms"]
  end

  subgraph Data["Persistence"]
    MDB[("MongoDB<br/>Users, Battles, Themes<br/>2dsphere + compound indexes")]
    RDS[("Redis optional<br/>cache + distributed socket adapter")]
  end

  subgraph Ops["Delivery"]
    GH["GitHub Actions<br/>lint, test, build, npm audit"]
    ECS["Docker images on AWS ECS"]
  end

  UI --> RTK --> AX
  UI --> R3F
  UI --> GM
  UI --> SC

  AX --> NX
  SC --> NX

  NX --> SEC --> SAN --> PROT --> RBAC --> API
  NX --> WS

  API --> MDB
  API --> RDS
  WS --> MDB
  WS --> RDS

  GH --> ECS --> NX
  ECS --> SEC
```

**Say this:**
> The backend is stateless and split into security middleware, auth/RBAC, REST controllers, and a Socket.io realtime layer. MongoDB is the source of truth; Redis is optional for caching and scaling Socket.io across replicas.

---

## 2. JWT Auth + Refresh Rotation Flow

```mermaid
sequenceDiagram
  autonumber
  participant U as User
  participant C as React Client
  participant AX as Axios Interceptor
  participant A as Auth API
  participant DB as MongoDB User

  U->>C: Submit email + password
  C->>A: POST /api/auth/login
  A->>DB: Find user + verify bcrypt password
  DB-->>A: User with role + status
  A->>A: Sign access token 15m + refresh token 7d
  A->>DB: Push refresh token to allowlist, max 3
  A-->>C: Set httpOnly cookies + return access token

  C->>AX: Call protected endpoint
  AX->>A: Authorization Bearer access token
  A-->>AX: 401 access token expired
  AX->>A: POST /api/auth/refresh with cookie
  A->>DB: Verify refresh token is in allowlist
  A->>DB: Rotate - remove old token, store new token
  A-->>AX: Set new access + refresh cookies
  AX->>A: Retry original request
  A-->>AX: 200 protected data
  AX-->>C: Resolve queued requests once

  U->>C: Logout
  C->>A: POST /api/auth/logout
  A->>DB: Remove refresh token from allowlist
  A-->>C: Clear auth cookies
```

**Say this:**
> Access tokens are short-lived and verified on every request. Refresh tokens are rotated on use and tracked in a server-side allowlist, so logout and token reuse invalidate the session. The axios interceptor refreshes once and queues concurrent 401 requests.

---

## 3. Request Pipeline + RBAC Enforcement

```mermaid
flowchart TD
  REQ["Incoming API Request"] --> LIM["Rate Limit + Helmet + CORS"]
  LIM --> SAN["Sanitize Input + Joi Validation"]
  SAN --> TOK{"Access Token Present?<br/>Bearer header or cookie"}

  TOK -- No --> E401["401 Unauthorized"]
  TOK -- Yes --> SIG["Verify JWT Signature + Expiry"]
  SIG --> LOOKUP["Load User from MongoDB"]
  LOOKUP --> STATUS{"status === active?"}

  STATUS -- No --> E403["403 Account banned / suspended"]
  STATUS -- Yes --> ATTACH["Attach req.user"]

  ATTACH --> GUARD{"Route Guard"}
  GUARD -->|Strict| STRICT{"role in allowedRoles?"}
  GUARD -->|Hierarchy| HIER{"ROLE_HIERARCHY[user.role] >= minimumRole?"}

  STRICT -- No --> F403["403 Forbidden"]
  HIER -- No --> F403
  STRICT -- Yes --> CTRL["Controller Handler"]
  HIER -- Yes --> CTRL

  CTRL --> RESP["ApiResponse Envelope<br/>2xx / 4xx / 5xx"]

  subgraph Roles["Role Hierarchy"]
    ADMIN["admin = 4"] --> ORG["organizer = 3"]
    ORG --> MOD["moderator = 2"]
    MOD --> USR["user = 1"]
  end
```

**Say this:**
> `protect` owns authentication and account-status checks. RBAC is enforced after authentication with two helpers: strict `authorize(...roles)` and hierarchical `authorizeAtLeast(minimumRole)`. Frontend role checks are only UX; backend middleware is the security boundary.

---

## 4. MongoDB Data Model + Geospatial Design

```mermaid
erDiagram
  USER ||--o{ BATTLE : hosts
  USER }o--o{ BATTLE : participates_in
  USER }o--|| THEME : selects
  BATTLE ||--o{ PARTICIPANT : embeds
  USER ||--o{ PARTICIPANT : appears_as

  USER {
    ObjectId _id PK
    string username UK
    string email UK
    string password "bcrypt hash, select false"
    string role "user | moderator | organizer | admin"
    string status "active | banned | suspended"
    Point location "GeoJSON [lng, lat] - 2dsphere index"
    object stats "xp, level, battlesWon, battlesLost, rank"
    array refreshTokens "allowlist max 3"
  }

  BATTLE {
    ObjectId _id PK
    string code UK
    string type "one_to_one | one_to_many"
    string mode "ranked | casual | tournament"
    string status "waiting | in_progress | completed | cancelled"
    ObjectId host FK
    array participants "embedded participant subdocuments"
    object mapZone "name + coordinates [lng, lat]"
    ObjectId winner FK
    array events "battle event log"
  }

  PARTICIPANT {
    ObjectId user FK
    string role "host | challenger | participant"
    number score
    boolean isReady
    boolean isWinner
  }

  THEME {
    ObjectId _id PK
    string key UK
    boolean isActive
    object tokens "theme colors + UI settings"
  }
```

**Indexes to mention:** `User(location:2dsphere)`, `User(role)`, `User(email)` unique, `Battle(type,status)`, `Battle(host)`, `Battle(participants.user)`, `Battle(createdAt)`, `Theme(isActive)`.

**Say this:**
> Battles embed participants and events because a battle room is read as one aggregate document. Users store GeoJSON `[longitude, latitude]` with a `2dsphere` index for `$near` / `$geoWithin` battle-zone queries. All hot lookup paths are indexed.

---

## 5. Battle Lifecycle + Realtime Socket Events

```mermaid
flowchart LR
  NEW(["New Battle"]) -->|"POST /api/battles<br/>emit battle:created"| WAIT["WAITING"]
  WAIT -->|"join / leave / ready<br/>emit battle:joined / left / ready"| WAIT
  WAIT -->|"start<br/>emit battle:started"| PROG["IN_PROGRESS"]
  WAIT -->|"cancel or host leaves<br/>emit battle:cancelled"| CANCEL["CANCELLED"]
  PROG -->|"finish<br/>emit battle:finished"| DONE["COMPLETED"]
  PROG -->|"cancel<br/>emit battle:cancelled"| CANCEL
  DONE --> END(["End"])
  CANCEL --> END

  subgraph ROOM["Socket.io room battle:{id}"]
    SUB["Clients emit battle:subscribe"] -.-> EVT["Server fans out lifecycle events<br/>created, joined, left, ready, started, finished, cancelled"]
  end

  WAIT -.-> EVT
  PROG -.-> EVT
  DONE -.-> EVT
  CANCEL -.-> EVT
```

**Say this:**
> REST endpoints own validated state transitions, and each successful transition broadcasts to the Socket.io room `battle:<id>`. Socket connections authenticate with the same access JWT on handshake; Redis adapter plus sticky sessions is the scale-out path for multiple backend replicas.

---

## Interview Closing Line

> The project demonstrates end-to-end ownership: secure auth and authorization, indexed document modeling with geospatial queries, realtime event fanout, performant 3D/map frontend integration, and CI/CD with linting, tests, builds, and security audits.
