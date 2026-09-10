# HarborFlow — Presentation Diagrams (Mermaid)

> **Optimized for black background slides, one diagram per slide.**
> Each diagram is compact — fits cleanly within a 16:9 frame.
>
> **How to use:**
> 1. Copy a diagram code block below
> 2. Paste into [mermaid.live](https://mermaid.live)
> 3. Download as **SVG**
> 4. Import into Canva

---

## Slide 1 — System Architecture

```mermaid
graph TB
    subgraph FRONTEND["Frontend — React + TypeScript"]
        D1["Dashboard"]
        D2["Fleet"]
        D3["Tasks"]
        D4["Analytics"]
    end

    subgraph API["API — FastAPI"]
        EP["REST Endpoints"]
        WS["WebSocket<br/>10 Hz"]
    end

    subgraph SIM["Simulation Engine"]
        G["PortGraph + FleetManager"]
        T["Tasks + Anomalies"]
    end

    subgraph INTEL["Intelligence"]
        AI["AI Assistant"]
        PL["Prolog Dispatch"]
    end

    subgraph EXT["External"]
        LLM["AI Providers"]
        DB["SQLite"]
    end

    FRONTEND --> API
    API --> SIM
    SIM --> INTEL
    INTEL --> EXT

    style FRONTEND fill:#0c1929,stroke:#38bdf8,color:#fff,stroke-width:2px
    style API fill:#0a2218,stroke:#4ade80,color:#fff,stroke-width:2px
    style SIM fill:#0a1f0a,stroke:#34d399,color:#fff,stroke-width:2px
    style INTEL fill:#1a0f2e,stroke:#c084fc,color:#fff,stroke-width:2px
    style EXT fill:#2a0f0f,stroke:#f87171,color:#fff,stroke-width:2px
    linkStyle default stroke:#94a3b8,stroke-width:2px
```

---

## Slide 2 — Data Flow

```mermaid
flowchart LR
    U["User"] -->|"actions"| F["FastAPI"]
    U -->|"chat"| AI["AI"]
    F -->|"tick 10Hz"| S["Simulation"]
    S -->|"broadcast"| W["WebSocket"]
    W --> R["React UI"]
    S --> P["Prolog"]
    AI --> E["AI Providers"]

    style U fill:#b45309,stroke:#fbbf24,color:#fff,stroke-width:2px
    style F fill:#0a2218,stroke:#4ade80,color:#fff,stroke-width:2px
    style S fill:#0a1f0a,stroke:#34d399,color:#fff,stroke-width:2px
    style W fill:#0c1929,stroke:#22d3ee,color:#fff,stroke-width:2px
    style R fill:#0c1929,stroke:#38bdf8,color:#fff,stroke-width:2px
    style AI fill:#1a0f2e,stroke:#c084fc,color:#fff,stroke-width:2px
    style P fill:#1a0f2e,stroke:#a855f7,color:#fff,stroke-width:2px
    style E fill:#2a0f0f,stroke:#f87171,color:#fff,stroke-width:2px
    linkStyle default stroke:#94a3b8,stroke-width:2px
```

---

## Slide 3 — Tech Stack

```mermaid
graph TB
    subgraph FE["Frontend"]
        A1["React 19"]
        A2["Three.js"]
        A3["Zustand"]
        A4["Tailwind"]
    end

    subgraph BE["Backend"]
        B1["Python 3.12"]
        B2["FastAPI"]
        B3["WebSockets"]
        B4["SWI-Prolog"]
    end

    subgraph INFRA["Infrastructure"]
        C1["Docker"]
        C2["Railway"]
        C3["SQLite"]
    end

    FE --> BE
    BE --> INFRA

    style FE fill:#0c1929,stroke:#38bdf8,color:#fff,stroke-width:2px
    style BE fill:#0a2218,stroke:#4ade80,color:#fff,stroke-width:2px
    style INFRA fill:#1a0f2e,stroke:#c084fc,color:#fff,stroke-width:2px
    linkStyle default stroke:#94a3b8,stroke-width:2px
```

---

## Slide 4 — Intelligence Pipeline

```mermaid
flowchart TB
    MSG["User Message"] --> AI["AI Assistant"]
    AI --> L1["Layer 1<br/>LLM Tool-Calling"]
    AI --> L2["Layer 2<br/>Regex Intent"]
    AI --> L3["Layer 3<br/>Plain Chat"]
    L1 --> OUT["Response"]
    L2 --> OUT
    L3 --> OUT

    T["Pending Tasks"] --> PL["Prolog Dispatch"]
    PL --> RULES["Eligibility Rules"]
    RULES --> COST["Cost Scoring"]
    COST --> BEST["Best AGV"]

    style MSG fill:#b45309,stroke:#fbbf24,color:#fff,stroke-width:2px
    style AI fill:#1a0f2e,stroke:#c084fc,color:#fff,stroke-width:2px
    style L1 fill:#1a0f2e,stroke:#a855f7,color:#fff,stroke-width:2px
    style L2 fill:#1a0f2e,stroke:#d946ef,color:#fff,stroke-width:2px
    style L3 fill:#1a0f2e,stroke:#e879f9,color:#fff,stroke-width:2px
    style OUT fill:#0a2218,stroke:#4ade80,color:#fff,stroke-width:2px
    style T fill:#0a2218,stroke:#4ade80,color:#fff,stroke-width:2px
    style PL fill:#0a1f0a,stroke:#34d399,color:#fff,stroke-width:2px
    style RULES fill:#0a1f0a,stroke:#34d399,color:#fff,stroke-width:2px
    style COST fill:#0a1f0a,stroke:#34d399,color:#fff,stroke-width:2px
    style BEST fill:#0a1f0a,stroke:#34d399,color:#fff,stroke-width:2px
    linkStyle default stroke:#94a3b8,stroke-width:2px
```

---

## Color Legend

| Layer | Stroke | Hex |
|-------|--------|-----|
| Frontend | Sky Blue | `#38bdf8` |
| API | Green | `#4ade80` |
| Engine | Emerald | `#34d399` |
| Intelligence | Purple | `#c084fc` |
| External | Red | `#f87171` |
| User | Amber | `#fbbf24` |

---

## Quick Reference

| Slide | Diagram | Nodes | Purpose |
|-------|---------|-------|---------|
| 1 | System Architecture | 5 layers, 10 nodes | Component overview |
| 2 | Data Flow | 8 nodes | Runtime data path |
| 3 | Tech Stack | 11 nodes | Technology choices |
| 4 | Intelligence Pipeline | 10 nodes | AI + Prolog internals |
