import type { TopicSeed } from '@mockforge/contracts';

/**
 * MockForge drill library (Phase 1 seed).
 *
 * Every entry is validated against topicSeedSchema before insert, and the
 * seed is idempotent (upsert by slug). Coverage: 20k+ req/s system design,
 * Node.js/V8 memory forensics, distributed locking correctness, database
 * isolation anomalies, epoll/socket internals, event-loop starvation,
 * indexing at scale, and webhook delivery guarantees.
 */
export const TOPIC_SEEDS: TopicSeed[] = [
  {
    slug: 'high-throughput-url-shortener',
    track: 'SYSTEM_DESIGN',
    category: 'Scalable Web Platforms',
    title: 'Design a URL shortener at 20,000+ req/s',
    difficulty: 'SENIOR',
    estimatedMinutes: 35,
    description:
      'End-to-end design of a read-heavy redirect service sustaining 20k req/s with a 15B-row keyspace, hot-key mitigation, and analytics that never block the redirect path.',
    prompt: `Design TinyLink, a URL shortener with the following contract and scale targets.

Product contract: users submit long URLs and receive a short code; optional custom aliases; links may be deactivated; click analytics are surfaced per link (daily counts, referrer, country). Redirects use HTTP 301 or 302 — you must pick and justify.

Scale targets (steady state, sustained): 20,000 redirect requests/second globally with p99 redirect latency under 80ms at the application tier; 2,000 write requests/second; 15 billion stored links with 3 years of growth headroom; peak single-link traffic of 5,000 req/s on one viral link.

Constraints: commodity VMs in one primary region plus a CDN; a budget that rules out exotic hardware; you must keep total data under control (state your estimate); the service must survive the loss of any single node without user-visible errors on the redirect path.

Walk me through: (1) capacity math for bandwidth, storage, and connection counts; (2) your key-generation strategy — hash-and-truncate versus sequential ID plus base62 encoding versus pre-generated ranges — including your collision analysis and how you make writes safe; (3) the redirect data path from edge to database and every cache layer in between; (4) how you handle the hot key: cache stampede protection, TTL jitter, and request coalescing; (5) the analytics write path so click counting never sits on the redirect critical path; (6) how the design fails: name the top three failure modes and your mitigation for each.`,
    systemPromptSeed: `You are a Staff-level system design interviewer at a top-tier infrastructure company conducting MockForge drill "high-throughput-url-shortener". Open by restating the scenario in one sentence and asking the candidate to clarify requirements. Enforce rigor: every throughput, latency, or storage claim must come with arithmetic (bytes per row, QPS per shard, fan-out factors). If the candidate proposes a cache, demand stampede analysis on the viral-link hot key. If they propose hashing for short codes, make them compute collision probability for a 7-character base62 keyspace at 15 billion keys and ask what happens on collision during a write. Push on 301 vs 302 semantics: browser caching, analytics correctness, and A/B implications. Ask at least one "what breaks at 200k req/s" question. Do not accept hand-waving like "use Redis" without sizing it (memory per entry, eviction policy, hit ratio assumptions). Conclude only after the candidate has covered: key generation safety, hot-key mitigation, analytics decoupling, and failure modes. Keep an adversarial but respectful tone; one question at a time; never reveal rubric scores during the session.`,
    probingQuestions: [
      'Compute the collision probability for a 7-character base62 keyspace at 15 billion stored links. At what length does your birthday-bound math force a strategy change, and what is that strategy?',
      'Why is hash-and-truncate of the long URL dangerous as a primary key strategy even with a uniqueness index? Give two concrete failure scenarios.',
      'Your viral link gets 5,000 req/s against one cache entry. Walk me through cache stampede: what happens at TTL expiry, and how do TTL jitter, request coalescing (single-flight), and stale-while-revalidate each change the outcome?',
      'Where exactly does click counting happen, and what does the write path look like from edge to analytics store? Why must it never be a synchronous insert on the redirect path?',
      'Explain your ID generation write path under 2,000 writes/s: range servers, Snowflake-style generators, or DB sequences — what fails when a node dies mid-range?',
      'A redirect row is deactivated but is still cached at the CDN for 24 hours. What is your consistency story for takedowns, and what TTL and purge strategy do you choose?',
      'What is your storage engine choice for the link table and why? Compare B-tree versus LSM under your 2,000 writes/s and read-heavy profile.',
      'The CDN offers to cache redirects entirely. What do you lose, and how do you reconcile CDN caching with per-link analytics and deactivation?',
      'Name the top three ways this system fails at 10x traffic and the specific mitigation you would build first.',
    ],
    evaluationFocus: {
      depth: [
        'Quantified capacity math (bandwidth, storage, QPS per tier) rather than component listing',
        'Key generation strategy with explicit collision analysis and write-safety argument',
        'Understanding of 301 vs 302 semantics and their effect on analytics and caching',
      ],
      edgeCases: [
        'Hot-key / viral-link scenario with stampede protection (jitter, single-flight, SWR)',
        'Deactivated or expired links still present in caches; takedown consistency',
        'Abuse loops and collision handling during writes',
      ],
      scalability: [
        'Sharding and read-scaling story for a 15B-row keyspace',
        'p99 latency reasoning across edge, cache, and origin',
        'Analytics pipeline that scales independently of redirects',
      ],
      articulation: [
        'Drives the session with explicit numbers and units',
        'States trade-offs and reverses decisions when constraints change',
        'Structures the answer: requirements, estimates, design, failure modes',
      ],
    },
    tags: ['url-shortener', 'caching', 'id-generation', 'key-value-store', 'hot-keys', 'cdn'],
    sortOrder: 10,
  },
  {
    slug: 'global-distributed-rate-limiter',
    track: 'SYSTEM_DESIGN',
    category: 'Traffic Management',
    title: 'Design a global distributed rate limiter for 20k+ req/s gateways',
    difficulty: 'SENIOR',
    estimatedMinutes: 35,
    description:
      'Build the rate-limiting backbone for 200 microservices: sliding-window and token-bucket semantics at 20k+ req/s per gateway, 1M rules, and a graceful degradation ladder.',
    prompt: `Design RateGuard, the central rate-limiting service for a platform of 200 microservices fronted by stateless API gateways.

Requirements: enforce per-tenant, per-endpoint, and per-IP limits across 1 million rules; the gateway fleet collectively handles 20,000+ requests/second at peak (each gateway node sees 500-2,000 req/s); limits are expressed as sliding windows of 1 second, 1 minute, and 1 hour; burst tolerance must be configurable per rule (allow short bursts above the sustained rate); decisions must be returned in under 5ms at p99; and the platform owner must choose explicitly whether the limiter fails open or closed, with a documented rationale for each rule class.

Constraints: gateways are stateless and may be added or removed at any time; rule definitions change up to 100 times/minute and must propagate within seconds; clocks across datacenter nodes can skew by up to 50ms; a single Redis cluster (3 masters) is available but you may choose not to centralize everything.

Walk me through: (1) your algorithm choice per window type — sliding-window log, sliding-window counter, token bucket, or GCRA — and the memory and accuracy trade-offs of each; (2) where state lives: fully centralized, gateway-local with periodic sync, or hybrid — and what staleness does to enforcement accuracy; (3) the exact Redis data structures and Lua scripting (or alternatives) you would use, and how you avoid hot keys when one tenant owns 30% of traffic; (4) rule distribution and versioning to 200 gateway nodes; (5) your degradation ladder: what happens when Redis is down, when the network partitions, and when a rogue tenant hammers a single rule; (6) how you test that the limiter itself is correct under concurrency.`,
    systemPromptSeed: `You are a Staff-level system design interviewer conducting MockForge drill "global-distributed-rate-limiter". Hold the candidate to algorithmic precision: make them derive why a naive fixed-window counter allows 2x bursts at window boundaries, and require the correction (sliding counter or token bucket). Demand memory math for a sliding-window log at 20k req/s versus a counter approximation. If they centralize in Redis, probe cluster-level hot spots (hash-slot skew when one tenant dominates), Lua atomicity, and round-trip latency budget of under 5ms p99; if they go gateway-local, probe staleness-induced over-admission and how periodic sync converges. Ask about clock skew explicitly and what GCRA does with idle time. Require a concrete degradation ladder with fail-open vs fail-closed chosen per rule class, not globally hand-waved. Finish with correctness under concurrency: two gateways racing on the same tenant bucket. One question at a time; demand numbers; do not score during the drill.`,
    probingQuestions: [
      'Derive why a naive fixed-window counter admits up to 2x the intended rate at window boundaries. How does a sliding-window counter fix this, and what approximation does it introduce?',
      'Compare memory cost at 20k req/s for a sliding-window log versus a token bucket for the same rule. When does the log become unacceptable?',
      'One tenant generates 30% of all traffic and maps to one Redis hash slot. What concretely happens to that shard, and what are two structural fixes?',
      'Your decision budget is 5ms p99. What is the round-trip cost of a centralized Redis decision, and where does that force you to place state?',
      'Gateways sync counters every 200ms. Compute the worst-case over-admission for a 100 req/min limit under that staleness. Is that acceptable for a billing endpoint?',
      'Explain GCRA (or leaky bucket) and why it needs no per-request storage of window history. What does it do when a client is idle for an hour?',
      'Nodes skew by up to 50ms. Which algorithms are sensitive to this and what is your mitigation?',
      'Walk me through your degradation ladder: Redis cluster down, network partition, and a rogue tenant hammering one rule. What fails open and what fails closed, and why?',
      'How do you push 1 million rules to 200 gateways with 100 rule changes per minute, and how does a gateway know its rule set is current?',
    ],
    evaluationFocus: {
      depth: [
        'Algorithmic precision on window semantics (fixed vs sliding vs token bucket vs GCRA)',
        'Memory and latency math per algorithm at the stated QPS',
        'Atomicity story for concurrent decisions (Lua, single-flight, or local counters)',
      ],
      edgeCases: [
        'Window-boundary bursts and burst tolerance configuration',
        'Clock skew between enforcers and its effect on correctness',
        'Rogue tenant, hot rule, and Redis outage behavior (fail-open/closed per class)',
      ],
      scalability: [
        'Hybrid state placement with quantified staleness impact',
        'Hot-key avoidance in a sharded counter store',
        'Rule distribution and versioning at 200 nodes',
      ],
      articulation: [
        'Chooses per-rule-class semantics instead of one global answer',
        'Quantifies over-admission under staleness',
        'Presents a coherent degradation ladder',
      ],
    },
    tags: ['rate-limiting', 'redis', 'sliding-window', 'token-bucket', 'multi-region', 'fail-open'],
    sortOrder: 20,
  },
  {
    slug: 'distributed-locking-leases',
    track: 'SYSTEM_DESIGN',
    category: 'Coordination & Consensus',
    title: 'Fix a double-charging bug: distributed locks, leases, and fencing tokens',
    difficulty: 'STAFF',
    estimatedMinutes: 40,
    description:
      'Diagnose why SETNX-based locking causes duplicate billing job execution, then redesign with leases, fencing tokens, and idempotency backstops — the correctness trilogy most candidates miss.',
    prompt: `You are on-call for a billing platform. Incidents: twice in the last month, the nightly invoicing job ran on two workers simultaneously and customers were double-charged. The current implementation: each worker executes SETNX billing_job_lock with EXPIRE 3600 at job start; whoever holds the key runs the job.

Infrastructure: 50 workers across 3 availability zones; the job takes 20-90 minutes; workers run on VMs that occasionally suffer 10-30 second GC pauses or hypervisor stalls; a Redis cluster (5 masters) and a 3-node etcd quorum are available; the ledger storage is Postgres; some downstream services (an S3-backed report writer) have no conditional-write API.

Your task, in order: (1) enumerate precisely why SETNX with EXPIRE is unsafe — cover the crash-before-expire-set race, expiry while the holder is paused, and the fact that locks provide mutual exclusion only under assumptions that fail in this topology; (2) redesign using lease-based locking: lease renewal, lease TTL sizing relative to the observed pause distribution, and what your failure detector actually means; (3) introduce fencing tokens: where they are generated, how the ledger must check them, and why they upgrade a "best effort" lock into a correctness guarantee; (4) handle the storage that cannot check fencing tokens (the S3 writer) — idempotency keys, dedupe tables, or content-addressing: pick one and defend it; (5) evaluate Redlock-style multi-node locking versus etcd/ZooKeeper session leases for this workload, including the split-brain argument and why a quorum-based lease with fencing is the standard answer; (6) state the residual risks you accept and how you detect violations (audit job-execution records, alarm on duplicate lease grants).`,
    systemPromptSeed: `You are a Staff-level interviewer conducting MockForge drill "distributed-locking-leases". This drill is about correctness, so be relentless on the three-part argument: (a) locks are advisory and expire; (b) expiry can happen while the owner still believes it holds the lock (GC pause, VM stall, clock skew); (c) therefore mutual exclusion needs either consensus-backed leases plus fencing tokens at the storage layer, or idempotent operations. If the candidate says "use Redlock", present the critique: Redlock provides correctness only if clocks are bounded and storage checks are absent — demand they explain the timingargument with a concrete interleaving where two workers both believe they hold the lock and both commit. Make them size the lease TTL from the observed 10-30s pause distribution (e.g. why TTL must exceed max expected stall plus renewal cadence, and what jitter prevents). For the S3 writer with no conditional writes, accept only concrete defenses: dedupe table keyed by job id in Postgres, or content-addressed writes with deterministic names. Close by asking how they would detect a fencing violation in production. One question at a time; require interleavings with named steps; never reveal scores.`,
    probingQuestions: [
      'Give me the exact interleaving, step by step, where SETNX with EXPIRE double-runs the job even though nothing "crashes" — a 25-second GC pause is enough. Where does the lock go?',
      'The worker crashes between SETNX and EXPIRE (they are separate commands). What happens, and why does SET NX EX in one command not fully fix it?',
      'You choose a 60-second lease TTL with renewal every 20s. Justify those numbers against the observed 10-30s stalls, and tell me what happens during a 45-second hypervisor freeze.',
      'What is a fencing token, where is it generated, and what exactly must Postgres do with it on every write for it to help?',
      'Worker A (paused, lock expired) holds fencing token 33; worker B holds token 34 and both write to Postgres. Walk me through what each write does and why no duplicate charge commits.',
      'The S3 report writer has no conditional-write API and no fencing check. Give me your concrete defense and walk through the failure it prevents.',
      'Why does Redlock not guarantee mutual exclusion when clocks can drift and the storage does not check tokens? What does it actually buy you?',
      'Compare an etcd session lease with a 3-node quorum against your Redis setup: what changes about failure detection and split-brain behavior?',
      'After all of this, what violations can still occur, and what production audit or alarm would catch a duplicate lease grant within minutes?',
    ],
    evaluationFocus: {
      depth: [
        'Precise interleavings showing why naive SETNX+EXPIRE is unsafe',
        'Lease mechanics: TTL sizing, renewal, failure detector semantics',
        'Fencing token end-to-end: generation, storage-side check, guarantee obtained',
      ],
      edgeCases: [
        'Holder paused past lease expiry (GC/VM stall) — two "owners" scenario',
        'Storage without conditional writes (S3) and the idempotency backstop chosen',
        'Clock skew and crash-between-commands races',
      ],
      scalability: [
        'Quorum-based coordination (etcd/ZK) versus multi-node Redis locks at 50 workers',
        'Renewal traffic and jitter at fleet scale',
        'Residual-risk acceptance with detection (audits, duplicate-grant alarms)',
      ],
      articulation: [
        'Argues with named-step interleavings, not adjectives',
        'Distinguishes best-effort efficiency locks from correctness locks',
        'Separates what each mechanism guarantees and what it cannot',
      ],
    },
    tags: ['distributed-locking', 'fencing-tokens', 'leases', 'etcd', 'redis', 'idempotency'],
    sortOrder: 30,
  },
  {
    slug: 'nodejs-event-loop-starvation',
    track: 'LANGUAGE_RUNTIME',
    category: 'Node.js & V8 Internals',
    title: 'Node.js p99 spikes: event-loop phases, libuv thread pools, and starvation',
    difficulty: 'SENIOR',
    estimatedMinutes: 30,
    description:
      'An API gateway with 2.3-second p99 spikes every few minutes. Root-cause through libuv phases, microtask starvation, thread-pool queuing, and CPU-bound work on the main thread.',
    prompt: `You own an HTTP API gateway built on Node.js 20 (single process per container, 8 containers behind an L7 load balancer). Symptom: p99 latency is 45ms normally, but spikes to 2.3 seconds for 30-60 second windows every few minutes. Mean latency barely moves, so your dashboards missed it. Profiling data you have collected: event-loop lag (perf_hooks monitorEventLoopDelay) shows 99th-percentile ticks of 1.9s during spikes; the process handles ~3,000 req/s at 60% CPU; the codebase includes per-request RSA signature verification (crypto.verify on 4KB payloads), JSON parsing of 8MB batch uploads, synchronous fs.statSync calls inside a config-reload path, and a retry queue built from recursive promise chains (.then handlers scheduling more .then handlers) that can grow to 50k pending items.

Walk me through, in order: (1) the libuv event-loop phases and where each of your four suspects inflicts damage (timers, pending callbacks, poll, check; microtask queue timing between phases); (2) why crypto.verify hurts you — which pool it borrows, what the default pool size is, how queuing behaves at 3,000 req/s, and your two options for fixing it (UV_THREADPOOL_SIZE tuning versus moving to worker_threads) with the trade-off of each; (3) the cost model of JSON.parse on an 8MB payload on the main thread and the correct containment strategy; (4) microtask starvation: explain nextTick versus promise microtasks, how a recursive promise chain starves I/O callbacks between loop phases, and how you would restructure the retry queue (timers, queueMicrotask discipline, or a real scheduler); (5) the fs.statSync call: what it blocks, and why "it is only one stat" is wrong at this load; (6) your measurement plan: which counters prove each hypothesis (event-loop delay histograms, thread-pool queue depth, GC pauses, per-endpoint latency), and the expected counter signature of each root cause.`,
    systemPromptSeed: `You are a Staff-level Node.js runtime interviewer conducting MockForge drill "nodejs-event-loop-starvation". Anchor the candidate in mechanism, not folklore: make them name the libuv phases in order and state between which phases the microtask queue drains. For crypto.verify, require: it uses the libuv thread pool, the pool defaults to 4 threads (UV_THREADPOOL_SIZE), 3,000 req/s of RSA verify saturates it and queues grow — then ask them to compute the queueing consequence or choose worker_threads with a bounded pool and explain backpressure. For the 8MB JSON.parse, demand the main-thread stall estimate (parse is O(n), tens of milliseconds) and a containment (streaming parse, splitting batches, or worker with structured transfer). On microtask starvation, they must distinguish process.nextTick (drains before moving on, can starve I/O) from promise microtasks (drained between phases) and propose a concrete restructure of the recursive promise retry queue. Treat fs.statSync as a "one slow syscall 3,000 times per second" question. Finish with a measurement plan mapping each hypothesis to a specific counter. One question at a time; require mechanism, numbers, and a fix for each suspect.`,
    probingQuestions: [
      'Name the libuv event-loop phases in order and state exactly when the microtask (promise) queue drains relative to them.',
      'crypto.verify on 4KB payloads: which pool does it use, what is the default size, and what does the queue look like at 3,000 req/s? Give me your fix and its trade-off.',
      'Raising UV_THREADPOOL_SIZE to 32: what improves, what silently degrades (hint: the same pool serves fs and DNS), and how do you size it with data?',
      'Estimate the main-thread stall for JSON.parse on an 8MB payload and describe the containment you would ship this week.',
      'Explain the difference between process.nextTick and promise microtasks, and how a 50k-deep recursive .then chain starves poll-phase callbacks.',
      'How would you restructure the retry queue so it cannot starve the loop: timers with capped concurrency, a scheduler, or bounded queues? Be concrete about backpressure.',
      'fs.statSync in a config-reload path: what exactly blocks, and why is it a p99 problem at 3,000 req/s even though it takes microseconds?',
      'Which counters would you watch to attribute the spike to thread-pool saturation versus microtask starvation versus GC? Describe the distinct signature of each.',
      'Why do mean latency and CPU% stay flat while p99 collapses? What does that tell you about where the time goes?',
    ],
    evaluationFocus: {
      depth: [
        'Libuv phase ordering and microtask drain points stated correctly',
        'Thread-pool mechanics: what shares the pool, default size, queueing behavior',
        'Cost model of main-thread CPU work (JSON.parse, RSA) with concrete containment',
      ],
      edgeCases: [
        'nextTick versus promise microtask starvation in recursive chains',
        'UV_THREADPOOL_SIZE tuning side effects on fs/DNS',
        'Sync syscalls in hot paths and "it is just one stat" fallacy',
      ],
      scalability: [
        'worker_threads vs cluster vs thread-pool sizing decisions with backpressure',
        'Per-endpoint isolation so one heavy route cannot starve others',
        'Measurement plan mapping each hypothesis to a specific counter',
      ],
      articulation: [
        'Explains mechanism before naming a fix',
        'Uses numbers (queue depths, stall ms) consistently',
        'Separates observation (counters) from diagnosis',
      ],
    },
    tags: ['event-loop', 'libuv', 'threadpool', 'worker-threads', 'microtasks', 'backpressure'],
    sortOrder: 40,
  },
  {
    slug: 'nodejs-memory-leak-forensics',
    track: 'LANGUAGE_RUNTIME',
    category: 'Node.js & V8 Internals',
    title: 'OOM every 26 hours: Node.js memory-leak forensics beyond heapUsed',
    difficulty: 'STAFF',
    estimatedMinutes: 40,
    description:
      'A container is OOM-killed every 26 hours while heapUsed looks stable. Diverge RSS from external memory, run heap-diff forensics, and build guardrails that stop regressions.',
    prompt: `A production pod is OOMKilled every 26 hours (memory limit 2GB). Your memory story over a day: RSS climbs steadily from 180MB to 1.9GB, but V8 heapUsed plateaus around 250MB after GC. process.memoryUsage() shows external climbing from 40MB to 1.2GB and arrayBuffers climbing similarly. The service proxies large HTTP payloads, holds a module-scope Map used as a response cache with no eviction, registers a listener on a shared EventEmitter per incoming request, keeps a retry queue of closures that capture request objects, and spawns streams whose consumers sometimes error out mid-pipe.

Walk me through: (1) the memory accounting model: RSS versus heapUsed versus external versus arrayBuffers — explain why heapUsed can look healthy while the process dies, and which V8/off-heap allocations land in external; (2) your forensic method: capturing heap snapshots safely in production (how, when, and the cost), taking two snapshots under identical load, and reading the comparison — shallow versus retained size, dominators, and retainer chains; (3) for each suspect, the retention mechanism and the fix: the unbounded Map cache (bound it how? LRU vs TTL vs WeakRef semantics and why WeakRef is wrong here), the per-request EventEmitter listeners (what MaxListenersExceededWarning would have told you), closures in the retry queue capturing request/response objects, and abandoned streams pinning Buffers (highWaterMark behavior and proper cleanup on error paths); (4) why Buffers and Socket objects make external memory diverge from the V8 heap, and how arrayBuffers corroborates the Buffer theory; (5) guardrails: budgets per subsystem, allocation-rate alarms, heap-diff regression tests, and how you would make this class of bug fail in CI before it fails in production.`,
    systemPromptSeed: `You are a Staff-level Node.js/V8 interviewer conducting MockForge drill "nodejs-memory-leak-forensics". The crux is the heapUsed/RSS divergence: if the candidate cannot explain external and arrayBuffers memory (Buffers live outside the V8 heap, accounted in external/arrayBuffers), redirect them there before anything else. Demand precise vocabulary: shallow vs retained size, dominator, retainer chain; make them describe an actual heap-diff workflow (two snapshots under identical load, sort by retained delta, follow the retainer chain to the GC root). For each suspect require the retention mechanism AND the fix with its trade-off: bounded LRU/TTL cache (and why WeakRef/FinalizationRegistry is the wrong tool for a correctness-relevant cache), listener accumulation (MaxListeners warning, once() vs off(), WeakMap-style association), closures in retry queues capturing req/res, and stream cleanup on error paths (destroy, pipeline, highWaterMark buffering). Close with guardrails: allocation-rate alarms, memory budgets per subsystem, heap-diff in CI. Do not let them say "restart the pod" as a fix. One question at a time; require them to distinguish symptom (RSS) from cause (retained objects).`,
    probingQuestions: [
      'Explain the relationship between rss, heapTotal, heapUsed, external, and arrayBuffers in process.memoryUsage(). Why does heapUsed plateau while RSS climbs to the OOM kill?',
      'Name three things in this service that allocate outside the V8 heap and land in external/arrayBuffers.',
      'Describe your heap-snapshot workflow in production: how you capture safely, what load conditions you need, and what a 400MB snapshot does to the pod.',
      'In a heap diff, what is the difference between shallow size and retained size, and why do you sort by retained delta to find the leak?',
      'For the module-scope Map cache: compare bounding by LRU, by TTL, and by WeakRef. Why is WeakRef the wrong tool for a response cache?',
      'A listener is registered on a shared EventEmitter per request. At what point does Node warn you, and what retention chain does each listener create?',
      'The retry queue stores closures that capture request objects. Explain the retention chain from the queue root to the Socket and its Buffers.',
      'What does highWaterMark control, and how does an abandoned stream mid-pipe pin memory? What is the correct cleanup on consumer error?',
      'Design the guardrails: which metric alarms first (external growth rate? GC frequency?), and how would a heap-diff regression test work in CI?',
    ],
    evaluationFocus: {
      depth: [
        'Correct memory accounting model (rss vs heapUsed vs external vs arrayBuffers)',
        'Heap-diff methodology: shallow vs retained, dominators, retainer chains',
        'Per-suspect retention mechanism and fix with trade-offs',
      ],
      edgeCases: [
        'Off-heap allocations (Buffers, Sockets) causing heapUsed blindness',
        'EventEmitter listener accumulation and the MaxListeners warning',
        'Stream abandonment pinning highWaterMark buffers',
      ],
      scalability: [
        'Bounded caching strategy (LRU/TTL) sized to the container budget',
        'Production-safe snapshot capture and allocation-rate alarms',
        'CI guardrails that fail memory regressions before production',
      ],
      articulation: [
        'Separates symptom (RSS) from cause (retained objects)',
        'Uses precise V8 vocabulary (retained, dominator, external)',
        'Proposes verification steps, not just fixes',
      ],
    },
    tags: ['memory-leaks', 'v8-gc', 'heap-snapshot', 'weakref', 'streams', 'buffers'],
    sortOrder: 50,
  },
  {
    slug: 'linux-epoll-c10k-sockets',
    track: 'OPERATING_SYSTEMS',
    category: 'Linux Kernel & Networking',
    title: '200k concurrent sockets: epoll, thundering herd, and the C10K playbook',
    difficulty: 'STAFF',
    estimatedMinutes: 40,
    description:
      'A TCP telemetry ingestion service must hold 200k concurrent connections at 80k events/s. Level-triggered versus edge-triggered, accept storms, socket memory, and zero-copy sends.',
    prompt: `You are scaling a TCP telemetry ingestion service on a 32-core Linux box (kernel 6.x). Targets: 200,000 concurrently open connections, 80,000 events/second, p99 event processing under 10ms, and survival of connection storms where 5,000 clients reconnect within one second after a network flap.

Current pain: the team uses poll() in a single-threaded acceptor with 16 worker threads sharing one epoll set in level-triggered mode; under connection storms, accept latency spikes to 300ms; memory per connection is unknown but the box swaps at ~120k connections; and kernel logs show TCPAbortOnOverflow increments during storms.

Walk me through: (1) why epoll wins over select/poll at this scale — the actual complexity difference and what epoll_ctl/epoll_wait cost per event; (2) level-triggered versus edge-triggered semantics: the read loop discipline ET requires (drain until EAGAIN), what happens if you forget, and whether EPOLLEXCLUSIVE or SO_REUSEPORT sharding is the right answer for your thundering herd on accept; (3) the accept storm: what somaxconn, tcp_max_syn_backlog, and the accept queue actually control, why TCPAbortOnOverflow appears, and your concrete tuning plan; (4) per-connection memory: what the kernel charges (sk_buff queues, rmem/wmem defaults) and how you compute the 200k-connection memory budget, plus which sysctls you would adjust and why; (5) TIME_WAIT accumulation with 5,000 reconnecting clients: ephemeral port exhaustion, tcp_tw_reuse, and why the listener-side settings matter more than client-side here; (6) send-path efficiency: write() versus writev() versus sendfile/splice for echoing acknowledgments, syscall overhead at 80k events/s, and when io_uring becomes worth the complexity; (7) your observability plan: which /proc entries, ss flags, and perf traces prove where latency actually comes from.`,
    systemPromptSeed: `You are a Staff-level kernel/networking interviewer conducting MockForge drill "linux-epoll-c10k-sockets". Insist on kernel mechanism: epoll_ctl O(1) registration and readiness lists versus poll O(n) scanning; LT delivering events until consumed versus ET delivering once requiring drain-to-EAGAIN. If the candidate chooses ET, make them state the starvation risk of unbounded drains and the read-loop discipline. For the accept storm, they must connect TCPAbortOnOverflow to a full accept queue (somaxconn/backlog) and give a tuning plan including SO_REUSEPORT per-core acceptors versus EPOLLEXCLUSIVE, with the herd trade-off named. On memory, require arithmetic: kernel socket buffer defaults (e.g. rmem ~200KB max, default ~128KB scheme) times 200k connections and which sysctls they would touch. TIME_WAIT: they must explain why the listener side rarely TIME_WAITs (server closes last in their design?) and where ephemeral ports bind. Send path: writev/sendfile vs write at 80k events/s and when io_uring pays off. Finish with observability: ss -ti retrans/rtt, /proc/net/sockstat, perf on softirq. One question at a time; demand syscall-level mechanism and numbers; never reveal scores.`,
    probingQuestions: [
      'What is the actual complexity difference between poll() over 200k fds and epoll_wait returning a ready list? Where does epoll pay, and when does poll still win?',
      'Level-triggered vs edge-triggered: state the read-loop discipline ET demands and the exact bug you ship if you forget it.',
      '16 worker threads share one epoll set in LT mode and a storm arrives. What is the thundering herd doing, and how do EPOLLEXCLUSIVE and SO_REUSEPORT differ in fixing it?',
      'TCPAbortOnOverflow is incrementing. Which queue is full, which tunables control it, and what does the client see?',
      'Compute a per-connection memory budget for 200k sockets with default rmem/wmem. Which sysctls do you change and what is the risk?',
      '5,000 clients reconnect at once: where does TIME_WAIT accumulate, when does ephemeral port exhaustion bite, and does tcp_tw_reuse help on the listener side?',
      'Your echo path sends 64-byte acks at 80k events/s. Why is syscall overhead the dominant cost, and what do writev, sendfile, and io_uring each change?',
      'Where would you observe softirq processing bottlenecks, and how does NIC multiqueue RSS interact with your SO_REUSEPORT sharding?',
      'Give the observability plan: which ss flags, /proc/net entries, and perf traces prove the latency source within five minutes of an incident.',
    ],
    evaluationFocus: {
      depth: [
        'epoll mechanics: registration, readiness lists, LT vs ET drain discipline',
        'Accept-queue and SYN-backlog semantics tied to TCPAbortOnOverflow',
        'Syscall cost model on the send path at 80k events/s',
      ],
      edgeCases: [
        'Connection storms: thundering herd, EPOLLEXCLUSIVE vs SO_REUSEPORT',
        'TIME_WAIT accumulation and ephemeral port exhaustion',
        'Partial reads/writes and EAGAIN handling correctness',
      ],
      scalability: [
        'Per-core sharding of acceptors and event loops to 32 cores',
        'Kernel memory budget arithmetic for 200k sockets with sysctl plan',
        'io_uring adoption criteria rather than hype',
      ],
      articulation: [
        'Talks in kernel primitives (sk_buff, backlog, softirq) precisely',
        'Pairs every tuning change with its failure risk',
        'Grounds claims in observable counters (ss, /proc, perf)',
      ],
    },
    tags: ['epoll', 'sockets', 'c10k', 'zero-copy', 'tcp', 'io-uring'],
    sortOrder: 60,
  },
  {
    slug: 'db-isolation-anomalies',
    track: 'DATABASES',
    category: 'Transactional Integrity',
    title: 'Double-spend in a ledger: isolation levels, write skew, and MVCC anomalies',
    difficulty: 'STAFF',
    estimatedMinutes: 40,
    description:
      'Auditors found a double-withdrawal under READ COMMITTED. Rebuild correctness with explicit anomaly taxonomy, MVCC mechanics, SSI, lock ordering, and a retry strategy that survives production.',
    prompt: `You own the ledger service of a fintech platform on PostgreSQL. History: the team runs READ COMMITTED because a previous SERIALIZABLE rollout caused retry storms and 400s; last month auditors reconstructed a duplicate withdrawal: two concurrent requests for the same account both read balance = 500, both passed a check-then-update, and both deducted 400 — the account ended at 100 instead of 100 minus 400. Separately, an on-call engineer once resolved a deadlock by adding an index, and nobody understands why that worked.

Rebuild the correctness story: (1) produce the anomaly taxonomy against the SQL standard levels: dirty read, non-repeatable read, phantom read, lost update, read skew, and write skew — and state precisely which anomalies remain possible at READ COMMITTED and at REPEATABLE READ in Postgres; (2) explain the check-then-update race above in MVCC terms: what snapshot each statement sees, why the UPDATE does not re-evaluate the check, and the three concrete fixes (single-statement conditional UPDATE, SELECT FOR UPDATE, SERIALIZABLE) with their contention profiles; (3) write skew: give the on-call/doctors example (two doctors may not both be off-call) and one from this ledger domain, and explain why neither user-level check catches it under snapshot isolation; (4) Postgres SSI: how serializable snapshots use predicate locks and read-write dependency tracking, why abort rates spiked during the failed rollout (which access patterns are poison — long transactions touching wide row sets), and how you would structure transactions to make SSI viable (short, single-partition, retryable); (5) deadlocks: construct a two-transaction deadlock over two account rows, explain victim selection, and justify lock ordering plus why the added index eliminated the deadlock (page-level vs row-level locking behavior); (6) the production posture: which invariants you push into constraints (unique, check, exclusion), which into explicit locking, and your client retry taxonomy (which SQLSTATEs retry, which fail fast).`,
    systemPromptSeed: `You are a Staff-level database interviewer conducting MockForge drill "db-isolation-anomalies". Hold the candidate to the anomaly taxonomy: at READ COMMITTED in Postgres, dirty reads are impossible but non-repeatable reads, phantoms, lost updates (via read-modify-write), and write skew are all possible; at REPEATABLE READ (snapshot isolation), non-repeatable reads disappear but write skew and read skew remain — they must say this precisely. The double-withdrawal must be explained in MVCC terms: each statement takes a fresh snapshot; the UPDATE does not re-check the balance condition the application evaluated; the canonical fix is a single conditional UPDATE (SET balance = balance - x WHERE balance >= x) checking row count, or SELECT FOR UPDATE. On write skew, require a concrete scenario beyond the textbook doctors example (e.g. two concurrent transfers each keeping one account above a floor). For SSI, probe why the previous rollout failed (long transactions, high abort storms) and what transaction shapes make SSI viable. Deadlocks: construct the two-tx interleaving, explain lock ordering, and connect the "index fixed it" story to page-lock granularity. Finish with retry taxonomy (40001 serialization failure retries with jitter; deadlocks 40P01; constraint violations fail fast). One question at a time; require precision, not vibes.`,
    probingQuestions: [
      'List every anomaly still possible at READ COMMITTED and at REPEATABLE READ in Postgres. Which one did the auditors actually observe?',
      'Explain the double-withdrawal in MVCC terms: what snapshot does each statement see, and why does the UPDATE not re-evaluate the balance check?',
      'Give me the exact single-statement conditional UPDATE that makes the withdrawal safe, and tell me what your code does when zero rows are updated.',
      'Compare SELECT FOR UPDATE versus SERIALIZABLE for this withdrawal under a hot-account workload: contention profile and latency consequences of each.',
      'Construct a write-skew scenario in this ledger domain that passes both per-request checks but violates a business invariant. Why does snapshot isolation permit it?',
      'Why did the SERIALIZABLE rollout cause retry storms? Which transaction shapes poison SSI, and how would you restructure them to be SSI-viable?',
      'Build the two-transaction deadlock over accounts A and B step by step. How does ordering all lock acquisition prevent it, and why did adding an index fix the original deadlock?',
      'Postgres REPEATABLE READ vs MySQL InnoDB REPEATABLE READ: how do their phantom protections differ (SSI vs next-key locks)?',
      'Which invariants do you move into database constraints (unique/check/exclusion) versus enforce with explicit locks, and what is your retry taxonomy per SQLSTATE?',
    ],
    evaluationFocus: {
      depth: [
        'Anomaly taxonomy per isolation level stated without hand-waving',
        'MVCC snapshot mechanics explaining check-then-update races',
        'SSI internals: predicate locks, read-write dependencies, abort-rate causes',
      ],
      edgeCases: [
        'Write skew with a domain-specific scenario, not just the textbook example',
        'Deadlock construction, victim selection, and the index/page-lock connection',
        'Lost updates via ORM read-modify-write patterns',
      ],
      scalability: [
        'Contention profiles of conditional UPDATE vs FOR UPDATE vs SERIALIZABLE',
        'Transaction shaping for SSI viability at production load',
        'Constraint-backed invariants that scale better than locks',
      ],
      articulation: [
        'Names SQLSTATEs and retry policies concretely',
        'Explains mechanism (snapshots, locks) before prescribing fixes',
        'Distinguishes correctness from performance trade-offs explicitly',
      ],
    },
    tags: ['transactions', 'isolation-levels', 'mvcc', 'write-skew', 'deadlocks', 'postgres'],
    sortOrder: 70,
  },
  {
    slug: 'db-indexing-query-tuning',
    track: 'DATABASES',
    category: 'Storage & Query Performance',
    title: '2.4B-row orders table: composite indexes, covering scans, and planner trust',
    difficulty: 'SENIOR',
    estimatedMinutes: 35,
    description:
      'A p95 4-second search over 2.4 billion rows. Design the index portfolio — composite, covering, partial, BRIN — and prove the planner agrees with you.',
    prompt: `You own an orders table with 2.4 billion rows on PostgreSQL. The dominant query: filter by status (7 values, 85% of rows are 'completed'), created_at range (typically last 24-72 hours), customer_id equality for signed-in users, and a join to customers for display fields. Current p95 is 4 seconds; EXPLAIN ANALYZE shows a sequential scan plus an external-merge sort spilling to disk. Storage budget allows adding at most ~400GB of indexes; the table ingests 8,000 rows/second and updates status transitions constantly.

Design and defend: (1) the composite index column order for the dominant query — apply the equality-first, range-last rule, explain why (status, customer_id, created_at) or (customer_id, status, created_at) depending on which predicate is present in every query, and why a (created_at, status) order fails the status filter; (2) covering indexes: which columns move into INCLUDE, what an index-only scan requires (visibility map!) and why your vacuum cadence suddenly matters; (3) partial indexes: an index restricted to active statuses — the selectivity math that makes it tiny, and the risk when the predicate stops matching query literals (planner must prove applicability); (4) BRIN on created_at: physical correlation requirements, block-range size, and when BRIN beats a B-tree by three orders of magnitude of size; (5) the write-side bill: every index multiplies insert/update cost and HOT updates survive only if indexed columns never change — reason about status transition updates specifically; (6) planner trust: how ndistinct estimates, correlation, and stale statistics flip the plan between index scan and seq scan, why the spilling sort disappeared after the right index, and how you verify with EXPLAIN (ANALYZE, BUFFERS) and pg_stat_user_indexes that an index earns its keep; (7) the operations story: CREATE INDEX CONCURRENTLY semantics, lock impact, duplicate-index detection, and your re-indexing policy.`,
    systemPromptSeed: `You are a Staff-level database performance interviewer conducting MockForge drill "db-indexing-query-tuning". Force the leftmost-prefix reasoning: given query predicates (status equality, customer_id equality, created_at range), the candidate must derive the column order and explain why a range column cannot sit between two equality columns. Require selectivity arithmetic: 85% completed rows means a status-leading index is useless for completed-only queries but a partial index on active statuses is tiny — make them compute it. On covering indexes, they must mention the visibility map and vacuum cadence for index-only scans, not just INCLUDE. On BRIN, demand the physical-correlation precondition (append-only-ish created_at) and the size comparison. On write amplification, connect status-transition updates to HOT update eligibility: updating an indexed column disables HOT; ask what that does at 8k inserts/s plus transitions. Finish with verification: EXPLAIN (ANALYZE, BUFFERS) reading, pg_stat_user_indexes idx_scan, and CREATE INDEX CONCURRENTLY lock semantics. One question at a time; require math and mechanism; do not reveal scores.`,
    probingQuestions: [
      'Given predicates status = ?, customer_id = ?, created_at BETWEEN, derive the composite index column order and explain the equality-first, range-last rule mechanically.',
      'Why does a (created_at, status, customer_id) index fail the dominant query while (customer_id, status, created_at) serves it? What can the leftmost prefix do here?',
      'A partial index WHERE status IN (active states): show the size math versus a full index, and explain how the planner proves a query can use it (and when it silently cannot).',
      'What does an index-only scan require beyond the index itself, and how does your vacuum cadence make or break it?',
      'When does a BRIN index on created_at beat a B-tree by orders of magnitude in size, and what data-layout property does it depend on?',
      'Your status transition updates an indexed column. What happens to HOT updates and to your write bill at 8k rows/s? How do you mitigate it?',
      'The sort spilled to disk in EXPLAIN ANALYZE. Which index property removes the sort entirely, and how do you confirm via BUFFERS?',
      'When does the planner reject your index and pick a seq scan? Talk ndistinct, correlation, and stale statistics.',
      'What are the lock semantics of CREATE INDEX CONCURRENTLY, how do you detect duplicate indexes, and what is your reindex policy for bloat?',
    ],
    evaluationFocus: {
      depth: [
        'Leftmost-prefix mechanics and column-order derivation from predicates',
        'Index-only scans tied to the visibility map and vacuum behavior',
        'Write amplification and HOT-update eligibility reasoning',
      ],
      edgeCases: [
        'Partial-index predicate applicability and planner match failures',
        'Sort spill elimination via index-provided ordering',
        'Planner flips caused by stale statistics and correlation',
      ],
      scalability: [
        'Index portfolio sized against a 400GB budget with selectivity math',
        'BRIN applicability criteria for append-only time series',
        'Operational policy: CONCURRENTLY builds, duplicate detection, reindexing',
      ],
      articulation: [
        'Argues from EXPLAIN (ANALYZE, BUFFERS) evidence',
        'Computes selectivity and size numbers explicitly',
        'Balances read gains against write-path costs',
      ],
    },
    tags: ['indexing', 'query-planner', 'covering-index', 'partial-index', 'brin', 'postgres'],
    sortOrder: 80,
  },
  {
    slug: 'webhook-delivery-fabric',
    track: 'SYSTEM_DESIGN',
    category: 'Event-Driven Architecture',
    title: 'Outbound webhooks at 30k deliveries/s: at-least-once, ordering, and poison isolation',
    difficulty: 'SENIOR',
    estimatedMinutes: 35,
    description:
      'Deliver 30k webhooks/second to flaky customer endpoints with at-least-once semantics, per-subscription ordering, backoff with jitter, poison isolation, and fair multi-tenant replay.',
    prompt: `Design HookRelay, an outbound webhook delivery platform. Customers register subscription endpoints; platform events (upstream producers emit 30,000 deliveries/second at peak) must be delivered as signed HTTP POSTs to those endpoints.

Contract: at-least-once delivery (duplicates possible, never silent loss within a 7-day retention window); per-subscription ordering of events that share an ordering key; retries with exponential backoff and jitter for up to 24 hours; a dead-letter queue per subscription with operator-triggered replay; per-endpoint rate limits that customers configure; HMAC signatures with key rotation windows; and fairness so one noisy customer cannot starve the queue for others.

Your design walk: (1) the delivery pipeline from producer to endpoint: buffering, partitioning by subscription/ordering key, and what partitioning does to head-of-line blocking; (2) at-least-once mechanics: where acks happen, what crash windows produce duplicates, and why the consumer-side dedupe (event ID with a bounded dedupe window) is the receiver's responsibility — including what you document for customers; (3) retry policy: backoff schedule with jitter, how you avoid retry storms against an already-dying endpoint, and circuit breaking per endpoint (thresholds, half-open probing); (4) poison isolation: what makes a delivery poison (4xx semantics, TLS failure, wrong DNS), how you quarantine without blocking the subscription, and your DLQ replay semantics (replay ordering, dedupe on replay, replay storms); (5) multi-tenancy fairness: queue-per-subscription versus sharded logs, weighted fair scheduling, and admission control when a customer endpoint is slow for hours; (6) exactly-once: explain why the pipeline cannot provide it end-to-end and what the transactional-outbox pattern buys on the producer side; (7) signatures: rotation windows where two keys verify, timestamp enforcement to kill replay attacks, and what you do when a customer endpoint validates with the old key during rotation.`,
    systemPromptSeed: `You are a Staff-level interviewer conducting MockForge drill "webhook-delivery-fabric". The delivery-semantics ladder is the spine: at-least-once is the honest guarantee, duplicates are inevitable (crash between send and ack), receiver-side idempotency via event ID is mandatory, and exactly-once end-to-end is not achievable without transactional coupling the user does not control — make the candidate articulate this instead of promising magic. On ordering, probe partition-by-ordering-key and its head-of-line-blocking cost: one slow endpoint freezes its partition — then require the mitigation (per-endpoint circuit breaking, quarantining, or splitting retries onto side channels) and the residual ordering violation they accept. On retries, demand a backoff schedule with jitter and the storm-avoidance argument. Poison isolation must be concrete: 410/4xx-fast-fail semantics, quarantine queues, DLQ replay with dedupe. On fairness, compare queue-per-subscription vs sharded logs and require weighted scheduling plus admission control when a customer is slow for hours. Close with the transactional outbox on the producer side and HMAC rotation windows. One question at a time; require concrete schedules, thresholds, and failure stories; never reveal scores.`,
    probingQuestions: [
      'Walk me through the crash window that produces a duplicate delivery even though you "only send once". Where exactly do you acknowledge, and why?',
      'Why is receiver-side dedupe by event ID mandatory, and what dedupe window do you document for customers? What happens to events older than the window?',
      'Partition deliveries by subscription ordering key: what is head-of-line blocking here, and what does one slow endpoint do to the whole partition?',
      'Give me your backoff schedule: base, cap, jitter type (full vs equal vs decorrelated), and how you avoid retry-storming a dying endpoint.',
      'Define your circuit-breaker thresholds, half-open probe behavior, and what happens to in-flight retries when the breaker opens.',
      'What makes a delivery poison versus just slow? Give your quarantine flow and the DLQ replay semantics including dedupe on replay.',
      'One customer endpoint is slow for six hours. Show how weighted fair scheduling and admission control keep their pain contained to their subscription.',
      'Explain why end-to-end exactly-once is not achievable here and what the transactional outbox buys on the producer side.',
      'Design the HMAC rotation: how long do both keys verify, what timestamp tolerance kills replay attacks, and what is your support story when a customer validates with the old key?',
    ],
    evaluationFocus: {
      depth: [
        'At-least-once mechanics: ack placement, duplicate windows, receiver dedupe contract',
        'Backoff/jitter schedule and circuit-breaker design with concrete thresholds',
        'Transactional-outbox reasoning for producer-side atomicity',
      ],
      edgeCases: [
        'Poison deliveries and quarantine without blocking the subscription',
        'DLQ replay storms and dedupe-on-replay semantics',
        'Slow-endpoint head-of-line blocking and its accepted ordering violations',
      ],
      scalability: [
        'Partitioning by ordering key versus queue-per-subscription trade-offs',
        'Weighted fair scheduling and admission control across tenants',
        '30k/s buffering and burst absorption design',
      ],
      articulation: [
        'States the delivery guarantee ladder honestly (no exactly-once magic)',
        'Quantifies retry schedules and dedupe windows',
        'Separates platform responsibility from customer responsibility',
      ],
    },
    tags: ['webhooks', 'at-least-once', 'idempotency', 'backpressure', 'dlq', 'multi-tenancy'],
    sortOrder: 90,
  },
];
