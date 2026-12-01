export const typeDefs = /* GraphQL */ `
  scalar JSON

  type Query {
    pods(namespace: String): [Pod!]!
    pod(name: String!, namespace: String): Pod

    deployments(namespace: String): [Deployment!]!
    deployment(name: String!, namespace: String): Deployment

    services(namespace: String): [Service!]!
    service(name: String!, namespace: String): Service

    nodes: [KubeNode!]!
    node(name: String!): KubeNode

    namespaces: [Namespace!]!

    clusterMetrics: ClusterMetrics!
    recentAIEvents: [AIEvent!]!

    argoCDApplications: [ArgoCDApplication!]!
    recentGitHubRuns: [GitHubRun!]!
    networkTopology: NetworkTopology!
    databaseTopology: DatabaseTopology!
    dnsTopology: DnsTopology!
    monitoringTopology: MonitoringTopology!
    llmTopology: LlmTopology!
  }

  type Pod {
    name: String!
    namespace: String!
    uid: String!
    phase: String!
    podIP: String
    hostIP: String
    startTime: String
    creationTimestamp: String!
    labels: JSON
    containers: [Container!]!
    conditions: [PodCondition!]!
  }

  type Container {
    name: String!
    image: String!
    ready: Boolean!
    restartCount: Int!
    state: String!
    ports: [ContainerPort!]!
  }

  type ContainerPort {
    name: String
    containerPort: Int!
    protocol: String!
  }

  type PodCondition {
    type: String!
    status: String!
    lastTransitionTime: String
  }

  type Deployment {
    name: String!
    namespace: String!
    uid: String!
    creationTimestamp: String!
    labels: JSON
    replicas: Int!
    readyReplicas: Int!
    availableReplicas: Int!
    unavailableReplicas: Int!
    updatedReplicas: Int!
    strategy: String
    conditions: [DeploymentCondition!]!
  }

  type DeploymentCondition {
    type: String!
    status: String!
    reason: String
    message: String
    lastTransitionTime: String
  }

  type Service {
    name: String!
    namespace: String!
    uid: String!
    type: String!
    clusterIP: String
    ports: [ServicePort!]!
    selector: JSON
    creationTimestamp: String!
  }

  type ServicePort {
    name: String
    port: Int!
    targetPort: String!
    protocol: String!
    nodePort: Int
  }

  type KubeNode {
    name: String!
    uid: String!
    labels: JSON
    creationTimestamp: String!
    conditions: [NodeCondition!]!
    capacity: NodeResources!
    allocatable: NodeResources!
    addresses: [NodeAddress!]!
    nodeInfo: NodeSystemInfo!
  }

  type NodeCondition {
    type: String!
    status: String!
    reason: String
    message: String
    lastTransitionTime: String
  }

  type NodeResources {
    cpu: String!
    memory: String!
    pods: String!
  }

  type NodeAddress {
    type: String!
    address: String!
  }

  type NodeSystemInfo {
    kubeletVersion: String!
    osImage: String!
    containerRuntimeVersion: String!
    architecture: String!
  }

  type Namespace {
    name: String!
    uid: String!
    status: String!
    creationTimestamp: String!
    labels: JSON
  }

  type ClusterMetrics {
    nodeCount: Int!
    totalPods: Int!
    runningPods: Int!
    pendingPods: Int!
    failedPods: Int!
    namespaceCount: Int!
    cpuUsageCores: Float
    memoryUsageBytes: Float
    totalCpuCores: Float
    totalMemoryBytes: Float
  }

  type Mutation {
    submitContactForm(input: ContactFormInput!): ContactFormResult!
  }

  input ContactFormInput {
    name: String!
    email: String!
    message: String!
  }

  type ContactFormResult {
    success: Boolean!
    message: String!
  }

  type Subscription {
    aiEventStream: AIEvent!
    clusterMetricsStream: ClusterMetrics!
    argoCDAppsStream: [ArgoCDApplication!]!
    githubRunsStream: [GitHubRun!]!
    networkTopologyStream: NetworkTopology!
  }

  type ArgoCDApplication {
    name: String!
    namespace: String!
    healthStatus: String!
    syncStatus: String!
    syncRevision: String!
    repoURL: String!
    path: String!
  }

  type GitHubRun {
    runId: String!
    name: String!
    repo: String!
    repoDisplayName: String!
    conclusion: String!
    htmlUrl: String!
    createdAt: String!
  }

  type AIEvent {
    eventId: String!
    timestamp: Float!
    endpoint: String!
    app: String!
    backend: String!
    model: String
    status: String!
    latencyMs: Float!
    usage: AIEventUsage!
    fromCache: Boolean!
  }

  type AIEventUsage {
    promptTokens: Int!
    completionTokens: Int!
  }

  enum NodeType {
    K8S_NODE
    NAS
    ROUTER
    SWITCH
    REPLICATED_STORAGE
    LOCAL_STORAGE
    OVERLAY_CONTROL
    OFFSITE_BACKUP
  }

  enum ZoneType {
    CLOUD
    HOME_NETWORK
    STORAGE
  }

  enum LinkType {
    TAILSCALE
    WIREGUARD
    ETHERNET
    MOCA
    BACKHAUL
    SECOND_NETWORK
    NVME_OF
    LOCAL_VOLUME
    ISCSI
    GARAGE_REPLICATION
    LOKI
    NFS
    OFFSITE_BACKUP
  }

  enum HealthStatus {
    HEALTHY
    DEGRADED
    OFFLINE
  }

  enum DatabaseEngine {
    POSTGRES
    MONGODB
    REDIS
    QDRANT
    INFLUXDB
    KAFKA
    PROMETHEUS
    FIRESTORE
  }

  enum DatabaseStorage {
    MAYASTOR
    LVM_LOCAL
    HOST_DISK
    NONE
    EXTERNAL
  }

  enum BackupTarget {
    GARAGE
    BACKBLAZE_B2
    CLOUDFLARE_R2
  }

  enum BackupStatus {
    HEALTHY
    OFFLINE
    UNKNOWN
  }

  type MonitoringTopology {
    stages: [MonitoringStage!]!
    nodes: [MonitoringNode!]!
    flows: [MonitoringFlow!]!
    lastUpdated: String!
  }

  type MonitoringStage {
    id: ID!
    label: String!
  }

  type MonitoringNode {
    id: ID!
    stage: ID!
    displayName: String!
    location: String!
    role: String!
    health: HealthStatus
    stat: String
    inferred: Boolean!
  }

  type MonitoringFlow {
    from: ID!
    to: ID!
    signal: String!
    note: String!
  }

  type LlmTopology {
    stages: [LlmStage!]!
    nodes: [LlmNode!]!
    flows: [LlmFlow!]!
    lastUpdated: String!
  }

  type LlmStage {
    id: ID!
    label: String!
  }

  type LlmNode {
    id: ID!
    stage: ID!
    displayName: String!
    location: String!
    role: String!
    health: HealthStatus
    stat: String
  }

  type LlmFlow {
    from: ID!
    to: ID!
    signal: String!
    note: String!
  }

  type DnsTopology {
    resolvers: [DnsResolver!]!
    clients: [DnsClient!]!
    nameKinds: [DnsNameKind!]!
    paths: [DnsPath!]!
    lastUpdated: String!
  }

  type DnsResolver {
    id: ID!
    displayName: String!
    location: String!
    role: String!
    health: HealthStatus
    stat: String
  }

  type DnsClient {
    id: ID!
    displayName: String!
    detail: String
  }

  type DnsNameKind {
    id: ID!
    label: String!
    example: String!
  }

  type DnsPath {
    client: ID!
    nameKind: ID!
    resolves: Boolean!
    summary: String!
    hops: [DnsHop!]!
  }

  type DnsHop {
    from: ID!
    to: ID!
    note: String!
    fallback: Boolean!
  }

  type DatabaseTopology {
    apps: [DatabaseApp!]!
    databases: [Database!]!
    lastUpdated: String!
  }

  type DatabaseApp {
    id: ID!
    displayName: String!
    databases: [ID!]!
  }

  type Database {
    id: ID!
    displayName: String!
    engine: DatabaseEngine!
    manager: String!
    health: HealthStatus!
    expectedInstances: Int!
    instances: [DatabaseInstance!]!
    "Set when Redis Sentinel guards the database; null otherwise."
    quorum: DatabaseQuorum
    storage: DatabaseStorage!
    backups: [DatabaseBackup!]!
  }

  "How many sentinels can reach the quorum needed for an automatic failover."
  type DatabaseQuorum {
    "Null when no sentinel reported: not known, rather than none."
    reachable: Int
    sentinels: Int!
  }

  type DatabaseInstance {
    name: String!
    role: String!
    machineId: ID
    machineName: String!
    ready: Boolean!
  }

  type DatabaseBackup {
    name: String!
    target: BackupTarget!
    status: BackupStatus!
    lastSuccess: String
  }

  type NetworkTopology {
    nodes: [NetworkNode!]!
    links: [NetworkLink!]!
    lastUpdated: String!
  }

  type NetworkNode {
    id: String!
    hostname: String!
    displayName: String!
    type: NodeType!
    zone: ZoneType!
    wireguardIp: String
    health: HealthStatus!
    services: [ServiceBadge!]!
    metrics: NodeMetrics
  }

  type NodeMetrics {
    cpuPercent: Float
    memoryPercent: Float
    memoryUsedMb: Float
    memoryTotalMb: Float
    storageUsedGb: Float
    storageTotalGb: Float
    uptime: String
  }

  type ServiceBadge {
    name: String!
    status: HealthStatus!
    port: Int
  }

  type NetworkLink {
    source: String!
    target: String!
    type: LinkType!
    status: HealthStatus!
    bandwidthBps: Float
    "Traffic on the link right now in bits per second. Null means nothing measures this link, not that it is idle."
    throughputBps: Float
    latencyMs: Float
    metadata: LinkMetadata
  }

  type LinkMetadata {
    lastHandshake: String
    via: String
    transferRxBytes: Float
    transferTxBytes: Float
    targetIqn: String
    partitionsShared: Int
    exportPath: String
    mountPoint: String
  }
`;
