// The monitoring stack: where telemetry comes from, what collects it, where it
// is kept, who reads it, and how an alert reaches a person.
//
// Hand-maintained from the live configuration (the Alloy pipelines, the
// Prometheus, Mimir, Tempo and Alertmanager settings, Grafana's datasources),
// read on 2026-11-20. Health and throughput are live; the structure is not.
// Percona Monitoring and Management (PMM) added 2026-11-30: a second,
// self-contained path that watches only the MongoDB clusters.
// Re-read against the live configuration on 2026-12-01: the SNMP exporter
// polls five devices, not one (four were added on 2026-11-27); HA Postgres,
// which holds every Postgres application database since that day, has its own
// source and collector; and Loki evaluates alert rules of its own.
// Redis exporter added 2026-12-01: before it nothing scraped Redis at all, and
// the sentinels' ability to fail over was not measured by anything.
//
//   stage    column on the page, left to right
//   signal   which live figures to attach (see resolvers/monitoringTopology.js)

export const MONITORING_STAGES = [
  { id: 'SOURCE', label: 'Sources' },
  { id: 'COLLECT', label: 'Collectors' },
  { id: 'STORE', label: 'Stores' },
  { id: 'USE', label: 'Read and evaluate' },
  { id: 'NOTIFY', label: 'Alerting' },
];

export const MONITORING_NODES = [
  // --- sources
  {
    id: 'workloads',
    stage: 'SOURCE',
    displayName: 'Pods and apps',
    location: 'Every namespace',
    role: 'Write logs to stdout, expose metrics endpoints, and send traces and profiles when instrumented.',
  },
  {
    id: 'kube-state',
    stage: 'SOURCE',
    displayName: 'Kubernetes state',
    location: 'kube-state-metrics, kubelet, node-exporter',
    role: 'What the cluster says about itself: object state, container resource use, and per-node hardware metrics.',
    signal: { workloads: ['prometheus-kube-state-metrics', 'prometheus-prometheus-node-exporter'] },
  },
  {
    id: 'hosts',
    stage: 'SOURCE',
    displayName: 'Hosts',
    location: 'Seven nodes and the ASUSTOR',
    role: 'Operating-system metrics and the systemd journal of each machine.',
  },
  {
    id: 'devices',
    stage: 'SOURCE',
    displayName: 'Network & storage gear',
    location: 'Routers, NAS units, UPS, Garage, WireGuard',
    role: 'Things that are not Kubernetes: router and NAS metrics over SNMP and node_exporter, UPS state, Garage and WireGuard exporters, the DNS filter.',
  },
  {
    id: 'caretta',
    stage: 'SOURCE',
    displayName: 'Caretta',
    location: 'eBPF probe on every node',
    role: 'Watches TCP connections in the kernel and reports which workload talks to which, with no changes to the apps.',
    signal: { workloads: ['caretta'], up: 'caretta' },
  },
  {
    id: 'beyla',
    stage: 'SOURCE',
    displayName: 'Beyla',
    location: 'eBPF probe inside Alloy',
    role: 'Instruments HTTP and gRPC calls from the kernel, producing request metrics and traces for apps that have no tracing code.',
    signal: { up: 'beyla' },
  },
  {
    id: 'probes',
    stage: 'SOURCE',
    displayName: 'Synthetic probes',
    location: 'Blackbox exporters',
    role: 'Ask from outside whether sites and hosts answer: HTTP checks of public pages and pings of home devices.',
    signal: { workloads: ['blackbox-exporter', 'blackbox-exporter-home'] },
  },
  {
    id: 'browsers',
    stage: 'SOURCE',
    displayName: 'Browsers',
    location: 'Visitors to the web apps',
    role: 'Front-end errors, web vitals and traces sent from the page itself (Faro).',
  },
  {
    id: 'mongodb',
    stage: 'SOURCE',
    displayName: 'MongoDB clusters',
    location: 'Three replica sets, nine pods',
    role: 'The Percona MongoDB databases behind three of the apps. Each server reports its own counters and replication state and, with its profiler switched on, keeps a record of every operation slower than 100 ms. Their pod logs take the normal path through Alloy like any other pod.',
  },
  {
    id: 'postgres',
    stage: 'SOURCE',
    displayName: 'HA Postgres',
    location: 'Patroni on the three servers, outside Kubernetes',
    role: 'The Postgres cluster behind most of the apps: three servers, one of them the leader, with a load balancer in front and a small etcd of its own to agree on who leads. Patroni, the load balancer and that etcd each publish their own metrics, and scheduled jobs record when the last backup succeeded. Postgres itself publishes nothing; it has to be asked.',
    // The three parts that expose metrics themselves, one target per server each.
    signal: { up: ['pg-ha-patroni', 'pg-ha-haproxy', 'pg-ha-etcd'] },
  },
  {
    id: 'redis',
    stage: 'SOURCE',
    displayName: 'Redis HA',
    location: 'Two data pods, three sentinels',
    role: 'The shared Redis: one primary, one replica, and three sentinels that vote on promoting the replica if the primary fails. None of them exposes metrics on its own; each answers when asked over the Redis protocol.',
  },

  // --- collectors
  {
    id: 'alloy',
    stage: 'COLLECT',
    displayName: 'Alloy',
    location: 'One per node',
    role: 'The main collector. Scrapes hosts, devices and the eBPF probes; tails pod logs, the journal and the ingress access log; profiles processes; and forwards each signal to its store.',
    signal: { workloads: ['prometheus-alloy'] },
  },
  {
    id: 'alloy-receivers',
    stage: 'COLLECT',
    displayName: 'Alloy receivers',
    location: 'Two pods',
    role: 'The front door for telemetry that is pushed: OpenTelemetry from apps and Faro from browsers.',
    signal: { workloads: ['alloy-receivers'] },
  },
  {
    id: 'alloy-nas',
    stage: 'COLLECT',
    displayName: 'Alloy on the NAS',
    location: 'ASUSTOR, outside the cluster',
    role: 'Collects from the NAS itself and its containers, scrapes the routers and takes in their syslog, so the home network is observed even when the cluster is not.',
    signal: { up: 'cadvisor-asustor' },
  },
  {
    id: 'snmp-exporter',
    stage: 'COLLECT',
    displayName: 'SNMP exporter',
    location: 'One pod in the cluster',
    role: 'A translator for gear that only speaks SNMP. Prometheus asks it about five devices in turn, it asks each one over SNMP and hands back the answer as metrics: how full the storage is on both NAS units and the main router, the port counters of the mesh router, and whether the core switch is up. The switch is asked for a single value every two minutes, because heavier polling has crashed it. Alloy on the NAS polls the NAS units and the main router as well, for their network counters and hardware readings.',
    // One scrape job per device.
    signal: {
      workloads: ['snmp-exporter'],
      up: ['snmp-synology', 'snmp-asustor', 'snmp-be88u', 'snmp-ax86u', 'snmp-trendnet'],
    },
  },
  {
    id: 'postgres-exporter',
    stage: 'COLLECT',
    displayName: 'Postgres exporters',
    location: 'One on each database server',
    role: 'Asks Postgres what is happening inside it, which the cluster metrics cannot show: how many of the shared connection slots are taken and by which app, whether a replication slot is holding back log files, whether the write-ahead log is still being archived, and how old the oldest transaction is. Every app shares this one cluster, so one of them using up the connections would lock out all the others while the cluster itself looked healthy. Each exporter logs in over the local socket as an account that can only read statistics and has no password.',
    signal: { up: ['pg-ha-postgres'] },
  },
  {
    id: 'redis-exporter',
    stage: 'COLLECT',
    displayName: 'Redis exporter',
    location: 'One pod in the cluster',
    role: 'A translator for Redis. Every 30 seconds Prometheus asks it about each of the five members by name; it logs in to that one, reads its state and hands it back as metrics. Asking each sentinel separately is what shows whether a majority of them can still agree to fail over, which pod readiness cannot. It holds passwords for those five addresses only.',
    // Two scrape jobs: the data pods and the sentinels.
    signal: { workloads: ['redis-ha-exporter'], up: ['redis-ha', 'redis-ha-sentinel'] },
  },
  {
    id: 'pmm-client',
    stage: 'COLLECT',
    displayName: 'PMM clients',
    location: 'A sidecar in each MongoDB pod',
    role: "The Percona Monitoring and Management agent, added to every MongoDB pod by the database operator. Next to the database it runs a MongoDB exporter, a host exporter and a reader for the profiler's slow-operation records, and pushes what they gather to the PMM server. It reaches the database over localhost, so no database port is opened for monitoring.",
    // pmmAgents: PMM's own count of clients connected to it right now.
    signal: {
      workloads: [
        'mongodb-educationelly-rs0',
        'mongodb-educationelly-graphql-rs0',
        'mongodb-intervalai-rs0',
      ],
      pmmAgents: true,
    },
  },

  // --- stores
  {
    id: 'prometheus',
    stage: 'STORE',
    displayName: 'Prometheus',
    location: 'In the cluster, 15 days',
    role: 'Scrapes cluster targets itself and keeps recent metrics. It evaluates the alert rules.',
    signal: { workloads: ['prometheus-prometheus-kube-prometheus-prometheus'], stat: 'prometheus' },
  },
  {
    id: 'mimir',
    stage: 'STORE',
    displayName: 'Mimir',
    location: 'In the cluster, 90 days',
    role: 'Long-term metrics, and the home for everything that is not Kubernetes. Blocks are stored in Garage.',
    signal: { workloads: ['mimir-monolithic'], stat: 'mimir' },
  },
  {
    id: 'loki',
    stage: 'STORE',
    displayName: 'Loki',
    location: 'On the ASUSTOR',
    role: 'All logs. It runs outside the cluster, so logs keep arriving and stay readable when the cluster is down.',
    signal: { up: 'cadvisor-asustor', inferred: true },
  },
  {
    id: 'tempo',
    stage: 'STORE',
    displayName: 'Tempo',
    location: 'In the cluster, 30 days',
    role: 'Traces: the path of one request across services. Stored in Garage.',
    signal: { workloads: ['tempo-monolithic'], stat: 'tempo' },
  },
  {
    id: 'pyroscope',
    stage: 'STORE',
    displayName: 'Pyroscope',
    location: 'In the cluster',
    role: 'Continuous profiles: where each process spends its CPU time. Stored in Garage.',
    signal: { workloads: ['pyroscope'], stat: 'pyroscope' },
  },
  {
    id: 'garage',
    stage: 'STORE',
    displayName: 'Garage S3',
    location: 'Seven-node object store',
    role: 'The disks underneath Mimir, Tempo and Pyroscope.',
    signal: { up: 'garage' },
  },
  {
    id: 'pmm-server',
    stage: 'STORE',
    displayName: 'Percona Monitoring and Management (PMM)',
    location: 'One pod, reached over the tailnet only',
    role: 'A monitoring server built for databases. It keeps the MongoDB metrics and slow-query samples in its own stores and serves its own dashboards and Query Analytics, which shows which queries cost the most time. It stands apart from the rest of this map: Prometheus does not scrape it, Grafana does not read it, and it sends no alerts.',
    signal: { workloads: ['pmm'] },
  },

  // --- read and evaluate
  {
    id: 'grafana',
    stage: 'USE',
    displayName: 'Grafana',
    location: 'Two pods',
    role: 'Dashboards and ad-hoc queries over every store.',
    signal: { workloads: ['prometheus-grafana'] },
  },
  {
    id: 'rules',
    stage: 'USE',
    displayName: 'Alert rules',
    location: 'Evaluated by Prometheus and by Loki',
    role: 'Conditions checked continuously against the metrics and, for a few, against the logs. A rule that holds for long enough fires an alert. Both evaluators send their alerts to the same Alertmanager. The count shown is the rules Prometheus evaluates.',
    signal: { stat: 'rules' },
  },
  {
    id: 'site',
    stage: 'USE',
    displayName: 'This site',
    location: 'The gateway behind these pages',
    role: 'The cluster pages you are looking at read their live figures from Prometheus and Mimir.',
  },

  // --- alerting
  {
    id: 'alertmanager',
    stage: 'NOTIFY',
    displayName: 'Alertmanager',
    location: 'Two replicas',
    role: 'Groups and de-duplicates firing alerts and decides who hears about them. Critical and warning alerts are sent on; the rest are dropped.',
    signal: { workloads: ['alertmanager-prometheus-kube-prometheus-alertmanager'], stat: 'alertmanager' },
  },
  {
    id: 'gotify',
    stage: 'NOTIFY',
    displayName: 'Gotify',
    location: 'Self-hosted push server',
    role: 'Delivers the alert to a phone. A small bridge translates Alertmanager webhooks into Gotify messages.',
    signal: { workloads: ['gotify', 'alertmanager-gotify-bridge'] },
  },
  {
    id: 'pushover',
    stage: 'NOTIFY',
    displayName: 'Pushover',
    location: 'Hosted push service, outside the home',
    role: 'A second path to the phone for critical alerts only. It does not depend on anything in the cluster beyond Alertmanager, and it repeats every five minutes until someone acknowledges it.',
    signal: { stat: 'pushover' },
  },
  {
    id: 'heartbeat',
    stage: 'NOTIFY',
    displayName: "Dead man's switch",
    location: 'healthchecks.io, outside the home',
    role: 'A job pings an outside service every five minutes. If the whole stack dies and nothing can send an alert, the missing ping raises one.',
    signal: { cron: 'healthchecks-heartbeat' },
  },
];

const flow = (from, to, signal, note) => ({ from, to, signal, note });

// signal: METRICS, LOGS, TRACES, PROFILES, ALERTS, QUERY or STORAGE.
export const MONITORING_FLOWS = [
  // metrics
  flow('kube-state', 'prometheus', 'METRICS', 'Prometheus scrapes cluster targets directly, found through ServiceMonitors.'),
  flow('workloads', 'prometheus', 'METRICS', 'Apps and operators that expose a metrics endpoint are scraped the same way.'),
  flow('probes', 'prometheus', 'METRICS', 'Probe results are scraped like any other target.'),
  flow('hosts', 'alloy', 'METRICS', 'Alloy reads host metrics on the node it runs on.'),
  flow('devices', 'alloy', 'METRICS', 'Alloy scrapes Garage and the WireGuard exporters.'),
  flow('caretta', 'alloy', 'METRICS', 'Alloy scrapes the connection map Caretta builds.'),
  flow('beyla', 'alloy', 'METRICS', 'Request rates and durations measured in the kernel.'),
  flow('devices', 'alloy-nas', 'METRICS', 'The NAS collects from itself, its containers, the routers and the UPS, and polls both NAS units and the main router over SNMP.'),
  flow('postgres', 'prometheus', 'METRICS', 'Prometheus scrapes Patroni, the load balancer and the cluster’s etcd on each server directly: who leads, replication lag, which servers the load balancer sends traffic to, and backup freshness.'),
  flow('postgres', 'postgres-exporter', 'METRICS', 'Each exporter queries the Postgres on its own server over the local socket: connections, replication slots, log archiving, transaction age.'),
  flow('postgres-exporter', 'prometheus', 'METRICS', 'Prometheus scrapes the three exporters. Alert rules on these metrics catch connection slots running out, a replication slot filling the disk, and log archiving that has stopped.'),
  flow('devices', 'snmp-exporter', 'METRICS', 'The exporter polls five devices over SNMP: both NAS units, the two routers and the core switch.'),
  flow('snmp-exporter', 'prometheus', 'METRICS', 'Prometheus scrapes the exporter once per device, and it answers with what that device just reported.'),
  flow('redis', 'redis-exporter', 'METRICS', 'The exporter queries each data pod and each sentinel directly: replication state, memory and clients from the data pods; from every sentinel, its own view of the primary and of the other sentinels.'),
  flow('redis-exporter', 'prometheus', 'METRICS', 'Prometheus scrapes the exporter once per member. Alert rules on these metrics catch a lost sentinel quorum, a primary that is down with no failover, and sentinels that disagree.'),
  flow('alloy', 'mimir', 'METRICS', 'Remote-written to Mimir for long-term keeping.'),
  flow('alloy', 'prometheus', 'METRICS', 'A copy of host metrics is also remote-written to Prometheus.'),
  flow('alloy-nas', 'mimir', 'METRICS', 'Remote-written to Mimir across the tailnet.'),
  flow('mongodb', 'pmm-client', 'METRICS', 'Exporters in the sidecar read each database server over localhost: operation counters, replication state, cache use and the host it runs on.'),
  flow('pmm-client', 'pmm-server', 'METRICS', 'Pushed to the PMM server, which keeps them in its own time-series store.'),

  // logs
  flow('workloads', 'alloy', 'LOGS', 'Alloy tails every pod log on its node.'),
  flow('hosts', 'alloy', 'LOGS', 'The systemd journal and the ingress access log.'),
  flow('devices', 'alloy-nas', 'LOGS', 'Routers send syslog to the NAS.'),
  flow('browsers', 'alloy-receivers', 'LOGS', 'Front-end errors and events from Faro.'),
  flow('alloy', 'loki', 'LOGS', 'Pushed to Loki on the NAS.'),
  flow('alloy-receivers', 'loki', 'LOGS', 'Pushed to Loki on the NAS.'),
  flow('alloy-nas', 'loki', 'LOGS', 'Written to Loki on the same machine.'),
  flow('mongodb', 'pmm-client', 'LOGS', "Not pod logs: the database profiler's records of slow operations, read by the sidecar."),
  flow('pmm-client', 'pmm-server', 'LOGS', 'Sent as query samples for Query Analytics.'),

  // traces
  flow('workloads', 'alloy-receivers', 'TRACES', 'Instrumented apps send OpenTelemetry traces.'),
  flow('browsers', 'alloy-receivers', 'TRACES', 'Page loads and requests traced from the browser.'),
  flow('beyla', 'alloy', 'TRACES', 'Traces generated in the kernel for uninstrumented apps.'),
  flow('alloy', 'tempo', 'TRACES', 'Batched and sent to Tempo.'),
  flow('alloy-receivers', 'tempo', 'TRACES', 'Batched and sent to Tempo.'),

  // profiles
  flow('workloads', 'alloy', 'PROFILES', 'Alloy profiles running processes with eBPF and scrapes profile endpoints.'),
  flow('workloads', 'alloy-receivers', 'PROFILES', 'Apps with a profiling SDK push their own.'),
  flow('alloy', 'pyroscope', 'PROFILES', 'Written to Pyroscope.'),
  flow('alloy-receivers', 'pyroscope', 'PROFILES', 'Written to Pyroscope.'),

  // storage
  flow('mimir', 'garage', 'STORAGE', 'Metric blocks.'),
  flow('tempo', 'garage', 'STORAGE', 'Trace blocks.'),
  flow('pyroscope', 'garage', 'STORAGE', 'Profile blocks.'),

  // reading
  flow('prometheus', 'grafana', 'QUERY', 'Recent cluster metrics.'),
  flow('mimir', 'grafana', 'QUERY', 'The default datasource: long-term and non-cluster metrics.'),
  flow('loki', 'grafana', 'QUERY', 'Logs.'),
  flow('tempo', 'grafana', 'QUERY', 'Traces, linked from logs and metrics.'),
  flow('pyroscope', 'grafana', 'QUERY', 'Profiles.'),
  flow('prometheus', 'site', 'QUERY', 'Cluster state, database and DNS health for these pages.'),
  flow('mimir', 'site', 'QUERY', 'Host, router and tunnel health for these pages.'),
  flow('prometheus', 'rules', 'QUERY', 'Most rules are evaluated by Prometheus against its metrics.'),
  flow('loki', 'rules', 'QUERY', 'A few rules are evaluated by Loki against the logs, for things that only show up there: storage path failures and rebuilds, object-store errors, and bursts of failed logins.'),

  // alerting
  flow('rules', 'alertmanager', 'ALERTS', 'A firing rule becomes an alert.'),
  flow('alertmanager', 'gotify', 'ALERTS', 'Critical and warning alerts are pushed to a phone.'),
  flow('alertmanager', 'pushover', 'ALERTS', 'Critical alerts are also sent here, at emergency priority.'),
  flow('alertmanager', 'heartbeat', 'ALERTS', 'An always-firing test alert proves the path works; a job reports that to the outside service.'),
];
